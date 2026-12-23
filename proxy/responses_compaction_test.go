package proxy

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"unicode/utf8"
)

const compactionHistory = `
	{"type":"message","role":"user","content":[{"type":"input_text","text":"fix the bug"}]},
	{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Looking at the code."}]},
	{"type":"function_call","call_id":"call_1","name":"shell","arguments":"{\"cmd\":\"ls\"}"},
	{"type":"function_call_output","call_id":"call_1","output":"main.go"},
	{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Fixed it."}]}`

const compactionTools = `"tools":[{"type":"function","name":"shell","parameters":{"type":"object","properties":{"cmd":{"type":"string"}}}}],"tool_choice":"auto","parallel_tool_calls":true`

func compactionBody(stream, store bool, history string) string {
	body, _ := json.Marshal(map[string]bool{"stream": stream, "store": store})
	return `{"model":"claude-sonnet-4.5",` + compactionTools + `,"text":{"format":{"type":"json_schema","name":"out","schema":{"type":"object"}}},"input":[` +
		history + `,{"type":"compaction_trigger"}],` + string(body[1:])
}

func postResponses(h *Handler, body string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(body)))
	return rec
}

// kiroRequestBodies answers every upstream call with answer and keeps the bodies it got.
func kiroRequestBodies(t *testing.T, bodies *[]string, answer func(call int, w http.ResponseWriter)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		if err != nil {
			t.Errorf("read upstream body: %v", err)
		}
		*bodies = append(*bodies, string(body))
		answer(len(*bodies), w)
	}
}

func writeKiroEvents(t *testing.T, w http.ResponseWriter, stopReason string, frames ...[]byte) {
	t.Helper()
	frames = append(frames, awsEventStreamFrame(t, "meteringEvent", map[string]interface{}{"usage": 0.01}))
	if stopReason != "" {
		frames = append(frames, awsEventStreamFrame(t, "metadataEvent", map[string]interface{}{"stopReason": stopReason}))
	}
	_, _ = w.Write(bytes.Join(frames, nil))
}

func onlyCompaction(t *testing.T, output []interface{}) string {
	t.Helper()
	if len(output) != 1 {
		t.Fatalf("output has %d items, want exactly one compaction: %v", len(output), output)
	}
	item := output[0].(map[string]interface{})
	if item["type"] != "compaction" {
		t.Fatalf("output item type = %v", item["type"])
	}
	if id, _ := item["id"].(string); !strings.HasPrefix(id, "cmp_") {
		t.Fatalf("compaction id = %v", item["id"])
	}
	content, _ := item["encrypted_content"].(string)
	return content
}

func TestCompactionTriggerReturnsOneItemThatLaterTurnsReplay(t *testing.T) {
	for _, stream := range []bool{false, true} {
		t.Run(map[bool]string{false: "json", true: "stream"}[stream], func(t *testing.T) {
			var bodies []string
			h := newResponsesTestHandler(t, kiroRequestBodies(t, &bodies, func(_ int, w http.ResponseWriter) {
				writeKiroTextResponse(t, w, "Fixed main.go; tests are next.")
			}))
			rec := postResponses(h, compactionBody(stream, false, compactionHistory))
			if rec.Code != http.StatusOK {
				t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
			}
			if len(bodies) != 1 {
				t.Fatalf("upstream calls = %d", len(bodies))
			}
			if !strings.Contains(bodies[0], "Create a compact continuation summary") || !strings.Contains(bodies[0], `"name":"shell"`) {
				t.Fatalf("summary request lacks the instruction or the tools: %s", bodies[0])
			}
			if strings.Contains(bodies[0], "JSON") {
				t.Fatalf("the turn's output schema reached the summary request: %s", bodies[0])
			}

			var response map[string]interface{}
			if stream {
				events := parseResponsesSSE(t, rec.Body.String())
				var names []string
				for _, event := range events {
					names = append(names, event.Name)
				}
				want := "response.created response.output_item.added response.output_item.done response.completed"
				if got := strings.Join(names, " "); got != want {
					t.Fatalf("events = %s, want %s", got, want)
				}
				response = responseSSEMap(t, events[len(events)-1].Data["response"])
			} else if err := json.Unmarshal(rec.Body.Bytes(), &response); err != nil {
				t.Fatal(err)
			}
			if response["status"] != "completed" {
				t.Fatalf("status = %v", response["status"])
			}
			content := onlyCompaction(t, response["output"].([]interface{}))

			next := postResponses(h, `{"model":"claude-sonnet-4.5","store":false,"input":[
				{"type":"message","role":"user","content":"fix the bug"},
				{"type":"compaction","encrypted_content":"`+content+`"},
				{"type":"message","role":"user","content":"go on"}]}`)
			if next.Code != http.StatusOK {
				t.Fatalf("replay status %d: %s", next.Code, next.Body.String())
			}
			if !strings.Contains(bodies[1], "Fixed main.go; tests are next.") {
				t.Fatalf("the summary did not reach Kiro on the next turn: %s", bodies[1])
			}
		})
	}
}

// Codex compacts in the middle of a turn too: the history then ends in a tool result, or in a
// call that never got one.
func TestCompactionAcceptsAnyHistoryEnd(t *testing.T) {
	for name, history := range map[string]string{
		"tool result":     `{"role":"user","content":"go"},{"type":"function_call","call_id":"c1","name":"shell","arguments":"{}"},{"type":"function_call_output","call_id":"c1","output":"main.go"}`,
		"unanswered call": `{"role":"user","content":"go"},{"type":"function_call","call_id":"c1","name":"shell","arguments":"{}"}`,
		"compaction":      `{"role":"user","content":"go"},{"type":"compaction","encrypted_content":"` + encodeCompaction("older summary") + `"}`,
	} {
		t.Run(name, func(t *testing.T) {
			var bodies []string
			h := newResponsesTestHandler(t, kiroRequestBodies(t, &bodies, func(_ int, w http.ResponseWriter) {
				writeKiroTextResponse(t, w, "summary")
			}))
			if rec := postResponses(h, compactionBody(false, false, history)); rec.Code != http.StatusOK {
				t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
			}
			if name == "compaction" && !strings.Contains(bodies[0], "older summary") {
				t.Fatalf("the older summary is missing: %s", bodies[0])
			}
		})
	}
}

func TestStoredCompactionStartsTheChainFromTheSummary(t *testing.T) {
	var bodies []string
	h := newResponsesTestHandler(t, kiroRequestBodies(t, &bodies, func(_ int, w http.ResponseWriter) {
		writeKiroTextResponse(t, w, "the summary")
	}))
	var response map[string]interface{}
	if err := json.Unmarshal(postResponses(h, compactionBody(false, true, compactionHistory)).Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	rec := postResponses(h, `{"model":"claude-sonnet-4.5","previous_response_id":"`+response["id"].(string)+`","input":"go on"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(bodies[1], "the summary") || strings.Contains(bodies[1], "Looking at the code") {
		t.Fatalf("chained turn should hold the summary and not the old history: %s", bodies[1])
	}
}

func TestCompactionRejectsBadInput(t *testing.T) {
	h := newResponsesTestHandler(t, func(http.ResponseWriter, *http.Request) { t.Error("upstream was called") })
	for name, tc := range map[string]struct{ input, want string }{
		"trigger not last":   {`{"type":"compaction_trigger"},{"role":"user","content":"hi"}`, "must be the last input item"},
		"two triggers":       {`{"role":"user","content":"hi"},{"type":"compaction_trigger"},{"type":"compaction_trigger"}`, "must be the last input item"},
		"nothing to compact": {`{"type":"compaction_trigger"}`, "no conversation to compact"},
		"foreign compaction": {`{"type":"compaction","encrypted_content":"gAAAAB"},{"role":"user","content":"hi"}`, "input[0] is a compaction this proxy did not write"},
	} {
		rec := postResponses(h, `{"model":"claude-sonnet-4.5","input":[`+tc.input+`]}`)
		if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), tc.want) {
			t.Errorf("%s: %d %s", name, rec.Code, rec.Body.String())
		}
	}
}

func TestCompactionTextMentioningTheTriggerIsAnOrdinaryTurn(t *testing.T) {
	h := newResponsesTestHandler(t, func(w http.ResponseWriter, _ *http.Request) { writeKiroTextResponse(t, w, "ok") })
	rec := postResponses(h, `{"model":"claude-sonnet-4.5","input":[{"role":"user","content":"what is a compaction_trigger?"}]}`)
	if rec.Code != http.StatusOK || strings.Contains(rec.Body.String(), `"compaction"`) {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
}

func TestCompactionRetriesOnceWithShorterToolOutput(t *testing.T) {
	big := `{"role":"user","content":"go"},{"type":"function_call","call_id":"c1","name":"shell","arguments":"{}"},{"type":"function_call_output","call_id":"c1","output":"` + strings.Repeat("x", 90_000) + `"}`
	for name, tc := range map[string]struct {
		history string
		fits    int
		calls   int
		status  int
	}{
		"fits after shortening": {big, 2, 2, http.StatusOK},
		"never fits":            {big, 99, 2, http.StatusBadRequest},
		"nothing to shorten":    {compactionHistory, 99, 1, http.StatusBadRequest},
	} {
		t.Run(name, func(t *testing.T) {
			var bodies []string
			h := newResponsesTestHandler(t, kiroRequestBodies(t, &bodies, func(call int, w http.ResponseWriter) {
				if call < tc.fits {
					w.WriteHeader(http.StatusBadRequest)
					_, _ = w.Write([]byte(`{"message":"Input is too long.","reason":"CONTENT_LENGTH_EXCEEDS_THRESHOLD"}`))
					return
				}
				writeKiroTextResponse(t, w, "summary")
			}))
			rec := postResponses(h, compactionBody(true, false, tc.history))
			if rec.Code != tc.status || len(bodies) != tc.calls {
				t.Fatalf("status %d calls %d: %s", rec.Code, len(bodies), rec.Body.String())
			}
			if tc.calls == 2 && len(bodies[1]) > 40_000 {
				t.Fatalf("second request still has %d bytes", len(bodies[1]))
			}
			if tc.status == http.StatusBadRequest && !strings.Contains(rec.Body.String(), `"context_length_exceeded"`) {
				t.Fatalf("Codex needs context_length_exceeded: %s", rec.Body.String())
			}
		})
	}
}

func TestCompactionWithoutASummaryFails(t *testing.T) {
	tool := func(t *testing.T) []byte {
		return awsEventStreamFrame(t, "toolUseEvent", map[string]interface{}{"toolUseId": "t1", "name": "shell", "input": `{"cmd":"ls"}`, "stop": true})
	}
	text := func(t *testing.T) []byte {
		return awsEventStreamFrame(t, "assistantResponseEvent", map[string]interface{}{"content": "half a summ"})
	}
	for name, tc := range map[string]struct {
		answer func(*testing.T, int, http.ResponseWriter)
		calls  int
		event  string
		want   string
		logged string
	}{
		"tool call twice": {func(t *testing.T, _ int, w http.ResponseWriter) { writeKiroEvents(t, w, "tool_use", tool(t)) }, 2, "response.failed", "called a tool", "tool_use"},
		"refusal":         {func(t *testing.T, _ int, w http.ResponseWriter) { writeKiroEvents(t, w, "content_filtered", text(t)) }, 1, "response.failed", `"invalid_prompt"`, "refusal"},
		"output limit":    {func(t *testing.T, _ int, w http.ResponseWriter) { writeKiroEvents(t, w, "max_tokens", text(t)) }, 1, "response.incomplete", `"max_output_tokens"`, "max_tokens"},
	} {
		t.Run(name, func(t *testing.T) {
			var bodies []string
			h := newResponsesTestHandler(t, kiroRequestBodies(t, &bodies, func(call int, w http.ResponseWriter) { tc.answer(t, call, w) }))
			rec := postResponses(h, compactionBody(true, false, compactionHistory))
			body := rec.Body.String()
			if len(bodies) != tc.calls || !strings.Contains(body, "event: "+tc.event) || !strings.Contains(body, tc.want) {
				t.Fatalf("calls %d: %s", len(bodies), body)
			}
			if strings.Contains(body, `"encrypted_content"`) {
				t.Fatalf("a failed compaction handed over an item: %s", body)
			}
			if logged := getObserveStore().RecentRequests(1)[0]; logged.StopReason != tc.logged {
				t.Fatalf("logged stop reason %q, want %q", logged.StopReason, tc.logged)
			}
		})
	}

	t.Run("error types without a stream", func(t *testing.T) {
		for stopReason, want := range map[string]struct {
			status  int
			errType string
		}{
			"tool_use":         {http.StatusBadGateway, "server_error"},
			"content_filtered": {http.StatusBadRequest, "invalid_request_error"},
		} {
			var bodies []string
			h := newResponsesTestHandler(t, kiroRequestBodies(t, &bodies, func(_ int, w http.ResponseWriter) {
				if stopReason == "tool_use" {
					writeKiroEvents(t, w, stopReason, tool(t))
					return
				}
				writeKiroEvents(t, w, stopReason, text(t))
			}))
			rec := postResponses(h, compactionBody(false, false, compactionHistory))
			if rec.Code != want.status || !strings.Contains(rec.Body.String(), `"type":"`+want.errType+`"`) {
				t.Errorf("%s: %d %s", stopReason, rec.Code, rec.Body.String())
			}
		}
	})

	//! Codex sends the whole history again after a server_error, and Kiro would reject it again.
	t.Run("rejected after the stream opened", func(t *testing.T) {
		var bodies []string
		h := newResponsesTestHandler(t, kiroRequestBodies(t, &bodies, func(call int, w http.ResponseWriter) {
			if call == 1 {
				writeKiroEvents(t, w, "tool_use", tool(t))
				return
			}
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"message":"Improperly formed request."}`))
		}))
		body := postResponses(h, compactionBody(true, false, compactionHistory)).Body.String()
		if !strings.Contains(body, "event: response.failed") || !strings.Contains(body, `"code":"invalid_prompt"`) {
			t.Fatal(body)
		}
	})

	t.Run("tool call then summary", func(t *testing.T) {
		var bodies []string
		h := newResponsesTestHandler(t, kiroRequestBodies(t, &bodies, func(call int, w http.ResponseWriter) {
			if call == 1 {
				writeKiroEvents(t, w, "tool_use", tool(t))
				return
			}
			writeKiroTextResponse(t, w, "summary")
		}))
		rec := postResponses(h, compactionBody(false, false, compactionHistory))
		if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), encodeCompaction("summary")) {
			t.Fatalf("%d %s", rec.Code, rec.Body.String())
		}
		if strings.Contains(bodies[1], `"toolSpecification"`) {
			t.Fatalf("second request still offers tools: %s", bodies[1])
		}
	})
}

func TestShortenToolOutputsKeepsTheNewest(t *testing.T) {
	old, recent := strings.Repeat("é", 20_000), strings.Repeat("n", 10_000)
	out := shortenToolOutputs([]OpenAIMessage{{Role: "tool", Content: old}, {Role: "user", Content: old}, {Role: "tool", Content: recent}}, 25_000)
	first := out[0].Content.(string)
	if out[2].Content != recent || out[1].Content != old {
		t.Fatal("only the oldest tool output should be shortened")
	}
	if total := len(first) + len(recent); total > 25_000 || total < 24_900 {
		t.Fatalf("tool output is %d bytes", total)
	}
	if !utf8.ValidString(first) || !strings.Contains(first, "shortened") {
		t.Fatal("the cut must be marked and keep whole characters")
	}
	if shortenToolOutputs(out, 25_000) != nil {
		t.Fatal("output within the budget needs no second cut")
	}
}

// TestCompactionOfTwoCallsCountsBoth: the first call was answered and billed whatever the second does.
func TestCompactionOfTwoCallsCountsBoth(t *testing.T) {
	for _, second := range []string{"answers", "fails", "is cancelled"} {
		t.Run(second, func(t *testing.T) {
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			var bodies []string
			h := newResponsesTestHandler(t, kiroRequestBodies(t, &bodies, func(call int, w http.ResponseWriter) {
				usage := awsEventStreamFrame(t, "contextUsageEvent", map[string]interface{}{"contextUsagePercentage": call})
				switch {
				case call == 1:
					writeKiroEvents(t, w, "tool_use", awsEventStreamFrame(t, "toolUseEvent", map[string]interface{}{"toolUseId": "t1", "name": "shell", "input": `{"cmd":"` + strings.Repeat("x", 400) + `"}`, "stop": true}), usage)
				case second == "answers":
					//! No stop reason: only the output cap can tell a cut summary.
					writeKiroEvents(t, w, "", awsEventStreamFrame(t, "assistantResponseEvent", map[string]interface{}{"content": "summary"}), usage)
				default:
					if second == "is cancelled" {
						cancel()
					}
					http.Error(w, `{"message":"Input is too long.","reason":"CONTENT_LENGTH_EXCEEDS_THRESHOLD"}`, http.StatusBadRequest)
				}
			}))
			body := strings.Replace(compactionBody(false, false, compactionHistory), "{", `{"max_output_tokens":50,`, 1)
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(body)).WithContext(ctx))
			row := getObserveStore().RecentRequests(1)[0]
			want := 0.01
			if second == "answers" {
				want = 0.02
				//! 1 % and 2 % of a 200,000-token window.
				if !strings.Contains(rec.Body.String(), encodeCompaction("summary")) || row.InTokens+row.OutTokens < 5900 {
					t.Errorf("tokens %d+%d: %s", row.InTokens, row.OutTokens, rec.Body)
				}
			}
			if len(bodies) != 2 || math.Abs(row.Credits-want) > 1e-9 {
				t.Errorf("%d calls, credits %v, want %v", len(bodies), row.Credits, want)
			}
		})
	}
}
