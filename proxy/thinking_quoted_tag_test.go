package proxy

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// inlineReply is what a client reads from one reply: the answer and the reasoning.
type inlineReply struct{ text, thinking string }

type inlineThinkingAPI struct {
	name string
	path string
	body func(stream, thinking bool) string
	read func(t *testing.T, stream bool, body []byte) inlineReply
}

func inlineThinkingAPIs() []inlineThinkingAPI {
	stream := func(on bool) string {
		if on {
			return `"stream":true,`
		}
		return ""
	}
	str := func(m map[string]interface{}, key string) string {
		s, _ := m[key].(string)
		return s
	}
	return []inlineThinkingAPI{
		{
			name: "messages", path: "/v1/messages",
			body: func(s, thinking bool) string {
				extra := ""
				if thinking {
					extra = `"thinking":{"type":"enabled","budget_tokens":1024},`
				}
				return `{"model":"claude-haiku-4.5","max_tokens":2048,` + stream(s) + extra + `"messages":[{"role":"user","content":"hi"}]}`
			},
			read: func(t *testing.T, s bool, body []byte) (out inlineReply) {
				if s {
					out.text, out.thinking = claudeStreamParts(t, string(body))
					return out
				}
				var resp struct {
					Content []map[string]interface{} `json:"content"`
				}
				if err := json.Unmarshal(body, &resp); err != nil {
					t.Fatalf("decode %s: %v", body, err)
				}
				for _, block := range resp.Content {
					out.text += str(block, "text")
					out.thinking += str(block, "thinking")
				}
				return out
			},
		},
		{
			name: "chat", path: "/v1/chat/completions",
			body: func(s, thinking bool) string {
				extra := ""
				if thinking {
					extra = `"reasoning_effort":"low",`
				}
				return `{"model":"claude-haiku-4.5",` + stream(s) + extra + `"messages":[{"role":"user","content":"hi"}]}`
			},
			read: func(t *testing.T, s bool, body []byte) (out inlineReply) {
				field := "message"
				var chunks []map[string]interface{}
				if s {
					field = "delta"
					for _, event := range readSSEEvents(t, body) {
						chunks = append(chunks, event.data)
					}
				} else {
					var resp map[string]interface{}
					if err := json.Unmarshal(body, &resp); err != nil {
						t.Fatalf("decode %s: %v", body, err)
					}
					chunks = append(chunks, resp)
				}
				for _, chunk := range chunks {
					choices, _ := chunk["choices"].([]interface{})
					for _, choice := range choices {
						message, _ := choice.(map[string]interface{})[field].(map[string]interface{})
						out.text += str(message, "content")
						out.thinking += str(message, "reasoning_content")
					}
				}
				return out
			},
		},
		{
			name: "responses", path: "/v1/responses",
			body: func(s, thinking bool) string {
				extra := ""
				if thinking {
					extra = `"reasoning":{"effort":"low","summary":"auto"},`
				}
				return `{"model":"claude-haiku-4.5","store":false,` + stream(s) + extra + `"input":"hi"}`
			},
			read: func(t *testing.T, s bool, body []byte) (out inlineReply) {
				if s {
					for _, event := range readSSEEvents(t, body) {
						switch event.name {
						case "response.output_text.delta":
							out.text += str(event.data, "delta")
						case "response.reasoning_summary_text.delta":
							out.thinking += str(event.data, "delta")
						}
					}
					return out
				}
				var resp struct {
					Output []struct {
						Content []map[string]interface{} `json:"content"`
						Summary []map[string]interface{} `json:"summary"`
					} `json:"output"`
				}
				if err := json.Unmarshal(body, &resp); err != nil {
					t.Fatalf("decode %s: %v", body, err)
				}
				for _, item := range resp.Output {
					for _, part := range item.Content {
						if part["type"] == "output_text" {
							out.text += str(part, "text")
						}
					}
					for _, part := range item.Summary {
						out.thinking += str(part, "text")
					}
				}
				return out
			},
		},
	}
}

// A <thinking> tag after the answer started is the answer quoting it. The streams took it for a
// block and lost everything behind it; stream and buffered replies must read the same text.
func TestInlineThinkingReadsTheSameStreamedAndBuffered(t *testing.T) {
	seedNativeModels(t, "claude-haiku-4.5")
	var chunks []string
	h := newStreamTestHandler(t, func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		frames := make([][]byte, 0, len(chunks)+2)
		for _, chunk := range chunks {
			frames = append(frames, answerFrame(t, chunk))
		}
		frames = append(frames, awsEventStreamFrame(t, "metadataEvent", map[string]interface{}{"stopReason": "end_turn"}), meteringFrame(t))
		writeFrames(w, frames...)
	})
	cases := []struct {
		name, answer string
		want         inlineReply
	}{
		{"tag named in the answer", "Use the `<thinking>` tag to open a block, then write the rest here.", inlineReply{text: "Use the `<thinking>` tag to open a block, then write the rest here."}},
		{"pair quoted in the answer", "Write `<thinking>` first and `</thinking>` last. Done.", inlineReply{text: "Write `<thinking>` first and `</thinking>` last. Done."}},
		{"block opens the answer", "<thinking>plan</thinking>\n\nFour.", inlineReply{"Four.", "plan"}},
		{"whitespace before the block", "\n\n<thinking>plan</thinking>\n\nFour.", inlineReply{"Four.", "plan"}},
		{"block, then the tag named", "<thinking>plan</thinking>\nA `<thinking>` tag opens it.", inlineReply{"A `<thinking>` tag opens it.", "plan"}},
		{"cut off mid-thought", "<thinking>plan the", inlineReply{thinking: "plan the"}},
	}
	for _, api := range inlineThinkingAPIs() {
		for _, tc := range cases {
			for _, size := range []int{0, 1, 7} {
				for _, thinking := range []bool{true, false} {
					want := tc.want
					if !thinking {
						want.thinking = ""
					}
					for _, stream := range []bool{true, false} {
						chunks = chunkRunes(tc.answer, size)
						rec := httptest.NewRecorder()
						h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, api.path, strings.NewReader(api.body(stream, thinking))))
						if got := api.read(t, stream, rec.Body.Bytes()); got != want {
							t.Errorf("%s, %s, %d-rune chunks, thinking %t, stream %t: got %+v, want %+v", api.name, tc.name, size, thinking, stream, got, want)
						}
					}
				}
			}
		}
	}
}

// The round after a hosted search is a message of its own: a model that thinks inline opens it
// with a block again, which must not reach the client as answer text.
func TestHostedSearchFollowupRoundThinkingIsNotAnswer(t *testing.T) {
	for _, stream := range []bool{true, false} {
		calls := 0
		h := newStreamTestHandler(t, func(w http.ResponseWriter, r *http.Request) {
			if calls++; calls == 1 {
				writeFrames(w, answerFrame(t, "<thinking>search first</thinking>\n\n"+goBlogSaid),
					awsEventStreamFrame(t, "toolUseEvent", map[string]interface{}{"toolUseId": "tooluse_ws1", "name": kiroWebSearchToolName, "input": `{"query":"go blog latest"}`, "stop": true}),
					meteringFrame(t))
				return
			}
			writeFrames(w, answerFrame(t, "<thin"), answerFrame(t, "king>read results</thinking>\n\n"+goBlogAnswer), meteringFrame(t))
		})
		stubMCPWebSearch(t, http.StatusOK, mcpGoBlogResults)
		api := inlineThinkingAPIs()[2]
		body := strings.Replace(api.body(stream, true), `"input":`, `"tools":[{"type":"web_search"}],"input":`, 1)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, api.path, strings.NewReader(body)))
		got := api.read(t, stream, rec.Body.Bytes())
		if calls != 2 {
			t.Fatalf("stream %t: %d rounds, want 2: %s", stream, calls, rec.Body)
		}
		if strings.Contains(got.text, "thinking>") || !strings.Contains(got.text, goBlogSaid) || !strings.Contains(got.text, goBlogAnswer) {
			t.Errorf("stream %t: answer = %q", stream, got.text)
		}
		if !strings.Contains(got.thinking, "search first") || !strings.Contains(got.thinking, "read results") {
			t.Errorf("stream %t: thinking = %q", stream, got.thinking)
		}
	}
}

func TestOutputLimitStopsAfterAQuotedThinkingTag(t *testing.T) {
	stream := &limitedStream{text: []string{"Open with <think", "ing> and write. ONE SEVEN TWO"}}
	rec := &limitRecorder{}
	if err := callKiroAutoContinue(context.Background(), nil, limitPayload(500, "SEVEN"), rec.callback(), stream.call); err != nil {
		t.Fatal(err)
	}
	if rec.text != "Open with <thinking> and write. ONE " {
		t.Fatalf("text = %q, want the cut before SEVEN", rec.text)
	}
}
