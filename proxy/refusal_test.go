package proxy

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

const refusalExplanation = "The selected model cannot continue this conversation."

func refusalFrame(t *testing.T, category, explanation string) []byte {
	refusal := map[string]interface{}{"explanation": explanation}
	if category != "" {
		refusal["category"] = category
	}
	return awsEventStreamFrame(t, "metadataEvent", map[string]interface{}{
		"stopReason": "CONTENT_FILTERED", "stopDetails": map[string]interface{}{"refusal": refusal},
	})
}

// refusedReply is what a client learns from a refused turn.
type refusedReply struct {
	stop, category, explanation string
	toolCalls                   int
}

// readRefusedReply reads a reply of any of the three APIs. For a stream, the tool calls are
// not counted: they went out before Kiro refused.
func readRefusedReply(t *testing.T, api string, stream bool, body []byte) (out refusedReply) {
	t.Helper()
	var final map[string]interface{}
	var refusalDelta string
	if stream {
		for _, event := range readSSEEvents(t, body) {
			switch event.name {
			case "message_delta":
				final = event.data["delta"].(map[string]interface{})
			case "response.refusal.delta":
				refusalDelta += event.data["delta"].(string)
			case "response.incomplete", "response.completed":
				final = event.data["response"].(map[string]interface{})
			case "":
				choice := event.data["choices"].([]interface{})[0].(map[string]interface{})
				if delta, _ := choice["delta"].(map[string]interface{}); delta["refusal"] != nil {
					refusalDelta += delta["refusal"].(string)
				}
				if choice["finish_reason"] != nil {
					final = choice
				}
			}
		}
	} else if err := json.Unmarshal(body, &final); err != nil {
		t.Fatalf("decode %s: %v", body, err)
	}
	if final == nil {
		t.Fatalf("%s: no final event in %s", api, body)
	}
	switch api {
	case "messages":
		out.stop, _ = final["stop_reason"].(string)
		details, _ := final["stop_details"].(map[string]interface{})
		if details != nil && details["type"] != "refusal" {
			t.Errorf("stop_details = %v", details)
		}
		out.category, _ = details["category"].(string)
		out.explanation, _ = details["explanation"].(string)
		blocks, _ := final["content"].([]interface{})
		for _, block := range blocks {
			if block.(map[string]interface{})["type"] == "tool_use" {
				out.toolCalls++
			}
		}
	case "chat":
		if stream {
			out.stop, _ = final["finish_reason"].(string)
			out.explanation = refusalDelta
			break
		}
		choice := final["choices"].([]interface{})[0].(map[string]interface{})
		message := choice["message"].(map[string]interface{})
		out.stop, _ = choice["finish_reason"].(string)
		out.explanation, _ = message["refusal"].(string)
		calls, _ := message["tool_calls"].([]interface{})
		out.toolCalls = len(calls)
	case "responses":
		details, _ := final["incomplete_details"].(map[string]interface{})
		reason, _ := details["reason"].(string)
		out.stop = final["status"].(string) + "/" + reason
		for _, item := range final["output"].([]interface{}) {
			item := item.(map[string]interface{})
			if item["type"] == "function_call" && !stream {
				out.toolCalls++
			}
			parts, _ := item["content"].([]interface{})
			for _, part := range parts {
				text, _ := part.(map[string]interface{})["refusal"].(string)
				out.explanation += text
			}
		}
		if stream && refusalDelta != out.explanation {
			t.Errorf("streamed refusal %q, final %q", refusalDelta, out.explanation)
		}
	}
	return out
}

// Kiro says why it refused in stopDetails. Every API has a field for that, a refusal must not
// read as a finished tool call, and the request log names it.
func TestRefusalReachesTheClientAndTheLog(t *testing.T) {
	seedNativeModels(t, "claude-haiku-4.5")
	var frames [][]byte
	h := newStreamTestHandler(t, func(w http.ResponseWriter, r *http.Request) { writeFrames(w, frames...) })
	text := answerFrame(t, "Let me look.")
	call := awsEventStreamFrame(t, "toolUseEvent", map[string]interface{}{"toolUseId": "tooluse_1", "name": "scan", "input": `{"host":"a"}`, "stop": true})
	cases := []struct {
		name        string
		frames      [][]byte
		category    string
		explanation string
		message     string
	}{
		{"nothing written", [][]byte{refusalFrame(t, "CYBER", refusalExplanation)}, "cyber", refusalExplanation,
			"The model refused this request (cyber): " + refusalExplanation},
		{"after a tool call", [][]byte{text, call, refusalFrame(t, "BIO", refusalExplanation), meteringFrame(t)}, "bio", refusalExplanation,
			"The model refused this request (bio): " + refusalExplanation},
		{"no category", [][]byte{refusalFrame(t, "", refusalExplanation)}, "", refusalExplanation,
			"The model refused this request: " + refusalExplanation},
		{"no details", [][]byte{awsEventStreamFrame(t, "metadataEvent", map[string]interface{}{"stopReason": "CONTENT_FILTERED"})}, "", "",
			"The model refused this request."},
		{"restricted after text", [][]byte{text, refusalFrame(t, "", restrictedModelText+".")}, "", restrictedModelText + ".",
			"The model refused this request: " + restrictedModelText + "."},
	}
	stops := map[string]string{"messages": "refusal", "chat": "content_filter", "responses": "incomplete/content_filter"}
	for _, api := range inlineThinkingAPIs() {
		for _, tc := range cases {
			for _, stream := range []bool{true, false} {
				frames = tc.frames
				rec := httptest.NewRecorder()
				h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, api.path, strings.NewReader(api.body(stream, false))))
				want := refusedReply{stop: stops[api.name], explanation: tc.explanation}
				if api.name == "messages" {
					want.category = tc.category
				}
				if got := readRefusedReply(t, api.name, stream, rec.Body.Bytes()); got != want {
					t.Errorf("%s, %s, stream %t: got %+v, want %+v\n%s", api.name, tc.name, stream, got, want, rec.Body)
				}
				logged := getObserveStore().RecentRequests(1)[0]
				if !logged.Success || logged.Status != http.StatusOK || logged.ErrorType != "refusal" || logged.Message != tc.message {
					t.Errorf("%s, %s, stream %t: logged %+v", api.name, tc.name, stream, logged)
				}
			}
		}
	}
	if page := getObserveStore().RequestPage(requestQuery{ErrorType: "refusal", Page: 1, PageSize: 5}); page.Total == 0 {
		t.Error("a search for refused requests found none")
	}
}

// A refused round ends the search loops: its searches are not run and not answered.
func TestRefusedSearchRoundEndsTheLoop(t *testing.T) {
	seedNativeModels(t, "claude-haiku-4.5")
	search := awsEventStreamFrame(t, "toolUseEvent", map[string]interface{}{"toolUseId": "tooluse_ws1", "name": kiroWebSearchToolName, "input": `{"query":"go blog latest"}`, "stop": true})
	tools := map[string]string{
		"messages":  `"tools":[{"type":"web_search_20250305","name":"web_search"},{"name":"scan","input_schema":{"type":"object"}}],"messages":`,
		"responses": `"tools":[{"type":"web_search"}],"input":`,
	}
	for _, api := range inlineThinkingAPIs() {
		if tools[api.name] == "" {
			continue
		}
		for _, stream := range []bool{true, false} {
			calls := 0
			h := newStreamTestHandler(t, func(w http.ResponseWriter, r *http.Request) {
				calls++
				writeFrames(w, search, refusalFrame(t, "CYBER", refusalExplanation), meteringFrame(t))
			})
			stubMCPWebSearch(t, http.StatusOK, mcpGoBlogResults)
			field := tools[api.name][strings.LastIndex(tools[api.name], ",")+1:]
			body := strings.Replace(api.body(stream, false), field, tools[api.name], 1)
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, api.path, strings.NewReader(body)))
			got := readRefusedReply(t, api.name, stream, rec.Body.Bytes())
			if calls != 1 || got.explanation != refusalExplanation || got.toolCalls != 0 {
				t.Errorf("%s, stream %t: %d calls, got %+v: %s", api.name, stream, calls, got, rec.Body)
			}
			if logged := getObserveStore().RecentRequests(1)[0]; logged.ErrorType != "refusal" {
				t.Errorf("%s, stream %t: logged %+v", api.name, stream, logged)
			}
		}
	}
}

// "Your access to this model is restricted" is about the account: another one takes the
// request, and the restricted account is not asked for that model again.
func TestRestrictedModelMovesToAnotherAccount(t *testing.T) {
	var calls []string
	restricted := ""
	h := newAttemptChainHandler(t, 3, func(w http.ResponseWriter, r *http.Request) {
		account := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer token-")
		calls = append(calls, account)
		if restricted == "" {
			restricted = account
		}
		if account == restricted {
			writeFrames(w, refusalFrame(t, "", restrictedModelText+". Contact support."))
			return
		}
		writeFrames(w, answerFrame(t, "answered"), meteringFrame(t))
	})
	for i, want := range []int{2, 1} {
		calls = nil
		rec := httptest.NewRecorder()
		h.handleClaudeNonStream(rec, withRequestTrace(httptest.NewRequest(http.MethodPost, "/v1/messages", nil), requestEndpointClaude), testKiroPayload(), "claude-sonnet-4.5", false, claudeThinkingResponseOptions{}, 1, nil, nil)
		if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "answered") || len(calls) != want || calls[len(calls)-1] == restricted {
			t.Fatalf("request %d: status %d calls %v (restricted %s): %s", i, rec.Code, calls, restricted, rec.Body)
		}
	}
}

func TestRestrictedModelTextIsMatchedWhole(t *testing.T) {
	for explanation, want := range map[string]bool{
		restrictedModelText: true,
		restrictedModelText + ". Contact your administrator.": true,
		restrictedModelText + " to safe topics":               false,
		"Note: " + restrictedModelText:                        false,
		"":                                                    false,
	} {
		err := kiroRefusal{Explanation: explanation}.restrictedModelError()
		if (err != nil) != want || isModelRefusal(err) != want {
			t.Errorf("%q: error %v, want restricted %t", explanation, err, want)
		}
	}
}
