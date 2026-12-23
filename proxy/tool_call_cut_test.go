package proxy

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
)

const halfScanArgs = `{"host":"a`

func TestUnfinishedCallEndsWithTheTurnsStopReason(t *testing.T) {
	half := toolEvents("t1", "scan", false, halfScanArgs)
	noID := toolEvents("", "scan", false, longToolArgs[:600])
	for _, event := range noID {
		delete(event.Event, "toolUseId")
	}
	drop := kiroStreamEvent{Type: kiroToolUseDropEvent, Event: map[string]interface{}{"toolUseId": "t1"}}
	brokenThenText := append(toolEvents("t1", "scan", true, halfScanArgs), textEvent("after"))
	for name, tc := range map[string]struct {
		events []kiroStreamEvent
		whole  bool
		want   []string
	}{
		"short":             {half, false, []string{"cut:t1"}},
		"no arguments":      {toolEvents("t1", "scan", false), false, []string{"cut:t1"}},
		"stop on half JSON": {toolEvents("t1", "scan", true, halfScanArgs), false, []string{"cut:t1"}},
		"text behind it":    {brokenThenText, false, []string{"cut:t1", "text:after"}},
		"dropped":           {append(half[:2:2], drop), false, []string{"cut:t1"}},
		"whole calls only":  {toolEvents("t1", "scan", false, longToolArgs[:600]), true, []string{"cut:t1"}},
		"after a finished call": {append(toolEvents("t0", "scan", true, `{"host":"b"}`), half...), false,
			[]string{"use:t0", "cut:t1"}},
	} {
		for _, reason := range []string{"CONTENT_FILTERED", "MAX_TOKENS"} {
			t.Run(name+"/"+reason, func(t *testing.T) {
				var log toolStreamLog
				callback := log.callback()
				if tc.whole {
					callback.OnToolInput = nil
				}
				events := append(tc.events[:len(tc.events):len(tc.events)], stopEvent(reason))
				if _, err := consumeKiroEvents(eventSource(events), callback); err != nil {
					t.Fatal(err)
				}
				log.expect(t, append(tc.want[:len(tc.want):len(tc.want)], "stop:"+reason)...)
			})
		}
		if name == "dropped" || name == "no arguments" || name == "after a finished call" {
			continue
		}
		for _, reason := range []string{"", "END_TURN", "TOOL_USE"} {
			t.Run(name+"/retried/"+reason, func(t *testing.T) {
				var log toolStreamLog
				callback := log.callback()
				if tc.whole {
					callback.OnToolInput = nil
				}
				events := append(tc.events[:len(tc.events):len(tc.events)], stopEvent(reason))
				emitted, err := consumeKiroEvents(eventSource(events), callback)
				if !errors.Is(err, errIncompleteKiroToolInput) || emitted {
					t.Fatalf("emitted = %t, err = %v", emitted, err)
				}
				log.expect(t)
			})
		}
	}

	var log toolStreamLog
	if _, err := consumeKiroEvents(eventSource(append(noID, stopEvent("MAX_TOKENS"))), log.callback()); err != nil {
		t.Fatal(err)
	}
	if len(log.steps) != 2 || !strings.HasPrefix(log.steps[0], "cut:") {
		t.Fatalf("a call with a made-up ID: steps = %q", log.steps)
	}
}

func TestSingleToolCallReportsACutOnlyWhenItIsTheClientsCall(t *testing.T) {
	half := append(toolEvents("t1", "scan", false, halfScanArgs), stopEvent("MAX_TOKENS"))
	var log toolStreamLog
	if _, err := consumeKiroEvents(eventSource(half), withSingleToolCall(log.callback())); err != nil {
		t.Fatal(err)
	}
	log.expect(t, "cut:t1", "stop:MAX_TOKENS")

	log = toolStreamLog{}
	events := append(toolEvents("t0", "scan", true, `{"host":"b"}`), half...)
	if _, err := consumeKiroEvents(eventSource(events), withSingleToolCall(log.callback())); err != nil {
		t.Fatal(err)
	}
	log.expect(t, "use:t0", "stop:MAX_TOKENS")
}

// cutCallRequest is one client API's request with the scan tool and any extra fields.
type cutCallRequest struct {
	path, body string
	// reason reads the reply's stop reason from a non-stream body or from the SSE events.
	reason func(t *testing.T, body []byte, stream bool) string
	// want holds the client's word for each upstream stop reason.
	want map[string]string
}

func jsonAt(t *testing.T, body []byte, path ...interface{}) interface{} {
	t.Helper()
	var value interface{}
	if err := json.Unmarshal(body, &value); err != nil {
		t.Fatalf("%v in %s", err, body)
	}
	return walkJSON(value, path...)
}

func walkJSON(value interface{}, path ...interface{}) interface{} {
	for _, step := range path {
		switch step := step.(type) {
		case string:
			object, _ := value.(map[string]interface{})
			value = object[step]
		case int:
			list, _ := value.([]interface{})
			if step >= len(list) {
				return nil
			}
			value = list[step]
		}
	}
	return value
}

func lastSSEValue(t *testing.T, body []byte, path ...interface{}) string {
	t.Helper()
	found := ""
	for _, event := range readSSEEvents(t, body) {
		if value, ok := walkJSON(event.data, path...).(string); ok {
			found = value
		}
	}
	return found
}

var cutCallRequests = map[string]cutCallRequest{
	"claude": {
		path: "/v1/messages",
		body: `"max_tokens":4096,"messages":[{"role":"user","content":"scan it"}],"tools":[{"name":"scan","input_schema":{"type":"object","properties":{"host":{"type":"string"}}}}]`,
		reason: func(t *testing.T, body []byte, stream bool) string {
			if stream {
				return lastSSEValue(t, body, "delta", "stop_reason")
			}
			reason, _ := jsonAt(t, body, "stop_reason").(string)
			return reason
		},
		want: map[string]string{"CONTENT_FILTERED": "refusal", "MAX_TOKENS": "max_tokens"},
	},
	"chat": {
		path: "/v1/chat/completions",
		body: `"messages":[{"role":"user","content":"scan it"}],"tools":[{"type":"function","function":{"name":"scan","parameters":{"type":"object","properties":{"host":{"type":"string"}}}}}]`,
		reason: func(t *testing.T, body []byte, stream bool) string {
			if stream {
				return lastSSEValue(t, body, "choices", 0, "finish_reason")
			}
			reason, _ := jsonAt(t, body, "choices", 0, "finish_reason").(string)
			return reason
		},
		want: map[string]string{"CONTENT_FILTERED": "content_filter", "MAX_TOKENS": "length"},
	},
	"responses": {
		path: "/v1/responses",
		body: `"input":"scan it","tools":[{"type":"function","name":"scan","parameters":{"type":"object","properties":{"host":{"type":"string"}}}}]`,
		reason: func(t *testing.T, body []byte, stream bool) string {
			if stream {
				return lastSSEValue(t, body, "response", "incomplete_details", "reason")
			}
			reason, _ := jsonAt(t, body, "incomplete_details", "reason").(string)
			return reason
		},
		want: map[string]string{"CONTENT_FILTERED": "content_filter", "MAX_TOKENS": "max_output_tokens"},
	},
}

// cutCallUpstream answers "Let me look." and a scan call without its end, and counts the calls.
func cutCallUpstream(t *testing.T, calls *atomic.Int32, reason func(call int32) string, before ...kiroStreamEvent) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		call := calls.Add(1)
		events := append([]kiroStreamEvent{textEvent("Let me look.")}, before...)
		stop := reason(call)
		if stop == "TOOL_USE" {
			events = append(events, toolEvents("t1", "scan", true, `{"host":"a"}`)...)
		} else {
			events = append(events, toolEvents("t1", "scan", false, halfScanArgs)...)
		}
		var frames [][]byte
		for _, event := range events {
			frames = append(frames, awsEventStreamFrame(t, event.Type, event.Event))
		}
		writeKiroEvents(t, w, stop, frames...)
	}
}

func postCutCall(t *testing.T, h *Handler, api cutCallRequest, stream bool, extra string) []byte {
	t.Helper()
	body := `{"model":"claude-sonnet-4.5",` + api.body + extra
	if stream {
		body += `,"stream":true`
	}
	rec := postJSON(h, api.path, body+"}")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body)
	}
	return rec.Body.Bytes()
}

func eachCutCallAPI(t *testing.T, run func(t *testing.T, api cutCallRequest, stream bool)) {
	for name, api := range cutCallRequests {
		for _, stream := range []bool{false, true} {
			mode := "/whole"
			if stream {
				mode = "/stream"
			}
			t.Run(name+mode, func(t *testing.T) { run(t, api, stream) })
		}
	}
}

func TestCutCallEndsTheReplyAfterOneUpstreamCall(t *testing.T) {
	finished := toolEvents("t0", "scan", true, `{"host":"whole-call"}`)
	for _, upstream := range []string{"CONTENT_FILTERED", "MAX_TOKENS"} {
		t.Run(upstream, func(t *testing.T) {
			eachCutCallAPI(t, func(t *testing.T, api cutCallRequest, stream bool) {
				for name, before := range map[string][]kiroStreamEvent{"alone": nil, "after a finished call": finished} {
					var calls atomic.Int32
					h := newResponsesTestHandler(t, cutCallUpstream(t, &calls, func(int32) string { return upstream }, before...))
					body := postCutCall(t, h, api, stream, "")
					if got := api.reason(t, body, stream); got != api.want[upstream] || calls.Load() != 1 {
						t.Fatalf("%s: reason %q after %d calls, want %q after 1: %s", name, got, calls.Load(), api.want[upstream], body)
					}
					if !strings.Contains(string(body), "Let me look.") || strings.Contains(string(body), "t1") {
						t.Fatalf("%s: the text is missing or the broken call was sent: %s", name, body)
					}
					//! A refused turn gives up its finished calls too, unless a stream has sent them already.
					want := before != nil && (stream || upstream != "CONTENT_FILTERED")
					if strings.Contains(string(body), "whole-call") != want {
						t.Fatalf("%s: finished call in the reply = %t, want %t: %s", name, !want, want, body)
					}
				}
			})
		})
	}
}

func TestCutCallUnderAForcedToolChoice(t *testing.T) {
	forced := map[string]string{
		"/v1/messages":         `,"tool_choice":{"type":"any"}`,
		"/v1/chat/completions": `,"tool_choice":"required"`,
		"/v1/responses":        `,"tool_choice":"required"`,
	}
	for _, upstream := range []string{"CONTENT_FILTERED", "MAX_TOKENS"} {
		eachCutCallAPI(t, func(t *testing.T, api cutCallRequest, stream bool) {
			var calls atomic.Int32
			h := newResponsesTestHandler(t, cutCallUpstream(t, &calls, func(int32) string { return upstream }))
			body := postCutCall(t, h, api, stream, forced[api.path])
			if got := api.reason(t, body, stream); got != api.want[upstream] || calls.Load() != 1 {
				t.Fatalf("reason %q after %d calls: %s", got, calls.Load(), body)
			}
		})
	}
}

func TestCutCallNextToTheWebSearchTool(t *testing.T) {
	webSearch := map[string]string{
		"/v1/messages":  `{"type":"web_search_20250305","name":"web_search"}`,
		"/v1/responses": `{"type":"web_search"}`,
	}
	for _, upstream := range []string{"CONTENT_FILTERED", "MAX_TOKENS"} {
		eachCutCallAPI(t, func(t *testing.T, api cutCallRequest, stream bool) {
			extra := ""
			if tool := webSearch[api.path]; tool != "" {
				api.body = strings.TrimSuffix(api.body, "]") + "," + tool + "]"
			} else {
				extra = `,"web_search_options":{}`
			}
			var calls atomic.Int32
			h := newResponsesTestHandler(t, cutCallUpstream(t, &calls, func(int32) string { return upstream }))
			body := postCutCall(t, h, api, stream, extra)
			if got := api.reason(t, body, stream); got != api.want[upstream] || calls.Load() != 1 {
				t.Fatalf("reason %q after %d calls: %s", got, calls.Load(), body)
			}
		})
	}
}

func TestCallBrokenWithoutAStopReasonIsStillRetried(t *testing.T) {
	forced := map[string]string{"/v1/messages": `,"tool_choice":{"type":"any"}`, "/v1/chat/completions": `,"tool_choice":"required"`, "/v1/responses": `,"tool_choice":"required"`}
	eachCutCallAPI(t, func(t *testing.T, api cutCallRequest, stream bool) {
		var calls atomic.Int32
		h := newResponsesTestHandler(t, cutCallUpstream(t, &calls, func(call int32) string {
			if call == 1 {
				return ""
			}
			return "TOOL_USE"
		}))
		//! A forced call is checked before anything goes out, so the retry shows in a stream too.
		body := postCutCall(t, h, api, stream, forced[api.path])
		if calls.Load() != 2 || !strings.Contains(string(body), "t1") {
			t.Fatalf("%d upstream calls, want the broken one retried: %s", calls.Load(), body)
		}
	})
}
