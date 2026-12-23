package proxy

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
)

// longToolArgs is a write call's arguments, long enough to stream.
var longToolArgs = `{"path":"/a.txt","content":"` + strings.Repeat("line of text\\n", 60) + `"}`

func splitEvery(s string, n int) []string {
	var parts []string
	for len(s) > n {
		parts, s = append(parts, s[:n]), s[n:]
	}
	return append(parts, s)
}

// toolEvents is a call's frames: the start, one per fragment and, with stop, the stop frame.
func toolEvents(id, name string, stop bool, fragments ...string) []kiroStreamEvent {
	events := []kiroStreamEvent{{Type: "toolUseEvent", Event: map[string]interface{}{"toolUseId": id, "name": name}}}
	for _, fragment := range fragments {
		events = append(events, kiroStreamEvent{Type: "toolUseEvent", Event: map[string]interface{}{"toolUseId": id, "input": fragment}})
	}
	if stop {
		events = append(events, kiroStreamEvent{Type: "toolUseEvent", Event: map[string]interface{}{"toolUseId": id, "stop": true}})
	}
	return events
}

func textEvent(text string) kiroStreamEvent {
	return kiroStreamEvent{Type: "assistantResponseEvent", Event: map[string]interface{}{"content": text}}
}

func stopEvent(reason string) kiroStreamEvent {
	return kiroStreamEvent{Type: "metadataEvent", Event: map[string]interface{}{"stopReason": reason}}
}

func eventSource(events []kiroStreamEvent) kiroEventSource {
	return func() (kiroStreamEvent, error) {
		if len(events) == 0 {
			return kiroStreamEvent{}, io.EOF
		}
		event := events[0]
		events = events[1:]
		return event, nil
	}
}

// toolStreamLog records what a handler sees, consecutive parts of one call joined.
type toolStreamLog struct {
	steps []string
	parts map[string]int
	args  map[string]string
	uses  map[string]KiroToolUse
}

func (l *toolStreamLog) callback() *KiroStreamCallback {
	l.parts, l.args, l.uses = map[string]int{}, map[string]string{}, map[string]KiroToolUse{}
	return &KiroStreamCallback{
		OnText: func(text string, thinking bool) { l.steps = append(l.steps, "text:"+text) },
		OnToolInput: func(in KiroToolInput) {
			if l.parts[in.ToolUseID] == 0 {
				l.steps = append(l.steps, "start:"+in.ToolUseID+":"+in.Name)
			}
			l.parts[in.ToolUseID]++
			l.args[in.ToolUseID] += in.Fragment
		},
		OnToolUse: func(tu KiroToolUse) {
			l.uses[tu.ToolUseID] = tu
			l.steps = append(l.steps, "use:"+tu.ToolUseID)
		},
		OnToolCut:    func(call KiroToolInput) { l.steps = append(l.steps, "cut:"+call.ToolUseID) },
		OnStopReason: func(reason string) { l.steps = append(l.steps, "stop:"+reason) },
	}
}

func (l *toolStreamLog) expect(t *testing.T, want ...string) {
	t.Helper()
	if !slices.Equal(l.steps, want) {
		t.Fatalf("steps = %q\nwant    %q", l.steps, want)
	}
}

func TestLongToolCallStreamsItsArguments(t *testing.T) {
	var log toolStreamLog
	events := append([]kiroStreamEvent{textEvent("Writing.")}, toolEvents("t1", "Write", true, splitEvery(longToolArgs, 50)...)...)
	if _, err := consumeKiroEvents(eventSource(append(events, stopEvent("TOOL_USE"))), log.callback()); err != nil {
		t.Fatal(err)
	}
	log.expect(t, "text:Writing.", "start:t1:Write", "use:t1", "stop:TOOL_USE")
	if log.args["t1"] != longToolArgs {
		t.Fatalf("parts do not add up to the arguments: %q", log.args["t1"])
	}
	if log.parts["t1"] < 5 {
		t.Fatalf("got %d parts, want one per frame after the first %d bytes", log.parts["t1"], toolInputHold)
	}
	if log.uses["t1"].Input["path"] != "/a.txt" {
		t.Fatalf("finished call = %#v", log.uses["t1"])
	}
}

func TestShortToolCallArrivesWholeAndStaysRetryable(t *testing.T) {
	var log toolStreamLog
	if _, err := consumeKiroEvents(eventSource(toolEvents("t1", "Bash", true, `{"command":`, `"ls"}`)), log.callback()); err != nil {
		t.Fatal(err)
	}
	log.expect(t, "use:t1", "stop:")

	log = toolStreamLog{}
	emitted, err := consumeKiroEvents(eventSource(toolEvents("t1", "Bash", false, `{"command":`)), log.callback())
	if !errors.Is(err, errIncompleteKiroToolInput) || emitted {
		t.Fatalf("emitted = %t, err = %v; a short cut call must be retryable", emitted, err)
	}
	log.expect(t)
}

func TestEventsInsideAStreamedCallWaitForItsEnd(t *testing.T) {
	parts := splitEvery(longToolArgs, 300)
	a, b := toolEvents("a", "Write", true, parts...), toolEvents("b", "Write", true, parts...)
	events := []kiroStreamEvent{a[0], b[0], a[1], b[1], textEvent("between")}
	//! A fragment without an ID continues the call that came last, here the waiting b.
	events = append(events, b[2], kiroStreamEvent{Type: "toolUseEvent", Event: map[string]interface{}{"input": parts[2]}})
	events = append(events, a[2:]...)
	events = append(events, b[len(b)-1], stopEvent("TOOL_USE"))
	var log toolStreamLog
	if _, err := consumeKiroEvents(eventSource(events), log.callback()); err != nil {
		t.Fatal(err)
	}
	log.expect(t, "start:a:Write", "use:a", "start:b:Write", "use:b", "text:between", "stop:TOOL_USE")
	if log.args["a"] != longToolArgs || log.args["b"] != longToolArgs {
		t.Fatal("interleaved calls mixed their arguments")
	}
}

func TestBrokenStreamedCallIsAnError(t *testing.T) {
	half := splitEvery(longToolArgs[:600], 100)
	for name, events := range map[string][]kiroStreamEvent{
		"stream ends":             toolEvents("t1", "Write", false, half...),
		"stop frame on half JSON": toolEvents("t1", "Write", true, half...),
		"end_turn":                append(toolEvents("t1", "Write", false, half...), stopEvent("END_TURN")),
		"tool_use":                append(toolEvents("t1", "Write", false, half...), stopEvent("TOOL_USE")),
		"dropped": append(toolEvents("t1", "Write", false, half...),
			kiroStreamEvent{Type: kiroToolUseDropEvent, Event: map[string]interface{}{"toolUseId": "t1"}}, stopEvent("END_TURN")),
		"arguments start over": append(toolEvents("t1", "Write", false, half...),
			kiroStreamEvent{Type: "toolUseEvent", Event: map[string]interface{}{"toolUseId": "t1", "input": map[string]interface{}{"path": "/b"}}}),
	} {
		t.Run(name, func(t *testing.T) {
			var log toolStreamLog
			emitted, err := consumeKiroEvents(eventSource(events), log.callback())
			if !errors.Is(err, errIncompleteKiroToolInput) || !emitted {
				t.Fatalf("emitted = %t, err = %v", emitted, err)
			}
			log.expect(t, "start:t1:Write")
		})
	}
}

func TestCallCutByTheOutputCapIsClosedWithThatReason(t *testing.T) {
	half := splitEvery(longToolArgs[:600], 100)
	drop := kiroStreamEvent{Type: kiroToolUseDropEvent, Event: map[string]interface{}{"toolUseId": "t1"}}
	for name, events := range map[string][]kiroStreamEvent{
		"dropped":      append(toolEvents("t1", "Write", false, half...), drop, stopEvent("MAX_TOKENS")),
		"no stop":      append(toolEvents("t1", "Write", false, half...), stopEvent("MAX_TOKENS")),
		"half JSON":    append(toolEvents("t1", "Write", true, half...), stopEvent("MAX_TOKENS")),
		"reason first": append([]kiroStreamEvent{stopEvent("MAX_TOKENS")}, toolEvents("t1", "Write", false, half...)...),
	} {
		t.Run(name, func(t *testing.T) {
			var log toolStreamLog
			if _, err := consumeKiroEvents(eventSource(events), log.callback()); err != nil {
				t.Fatal(err)
			}
			log.expect(t, "start:t1:Write", "cut:t1", "stop:MAX_TOKENS")
		})
	}
}

func TestLeakedMarkupOfAStreamedCallIsNotRunTwice(t *testing.T) {
	content := strings.Repeat("x", 400)
	markup := `<function_calls><invoke name="Read"><parameter name="path">` + content + `</parameter></invoke></function_calls>`
	var log toolStreamLog
	callback := log.callback()
	callback.markupTools = markupTestTools()
	events := append([]kiroStreamEvent{textEvent("Reading.")}, toolEvents("t1", "Read", true, splitEvery(`{"path":"`+content+`"}`, 90)...)...)
	if _, err := consumeKiroEvents(eventSource(append(events, textEvent(markup))), callback); err != nil {
		t.Fatal(err)
	}
	log.expect(t, "text:Reading.", "start:t1:Read", "use:t1", "stop:")
}

func TestHeldTextGoesOutBeforeAStreamedCall(t *testing.T) {
	var log toolStreamLog
	callback := log.callback()
	callback.markupTools = markupTestTools()
	//! The space and the DSML opener are held back: one belongs before the call, the other is dropped.
	events := append([]kiroStreamEvent{textEvent("Reading.\n<｜DSML｜function_calls")}, toolEvents("t1", "Read", true, splitEvery(longToolArgs, 300)...)...)
	if _, err := consumeKiroEvents(eventSource(events), callback); err != nil {
		t.Fatal(err)
	}
	log.expect(t, "text:Reading.", "start:t1:Read", "use:t1", "stop:")
}

func TestCallWithoutAnIDIsNotStreamed(t *testing.T) {
	events := toolEvents("", "Write", false, longToolArgs)
	delete(events[1].Event, "toolUseId")
	//! Kiro's own ID may arrive late; a client must never see the made-up one replaced.
	events = append(events, kiroStreamEvent{Type: "toolUseEvent", Event: map[string]interface{}{"toolUseId": "real", "name": "Write", "stop": true}})
	var log toolStreamLog
	if _, err := consumeKiroEvents(eventSource(events), log.callback()); err != nil {
		t.Fatal(err)
	}
	log.expect(t, "use:real", "stop:")
}

func TestSingleToolCallStreamsOnlyTheFirst(t *testing.T) {
	var log toolStreamLog
	parts := splitEvery(longToolArgs, 200)
	events := append(toolEvents("a", "Write", true, parts...), toolEvents("b", "Write", true, parts...)...)
	events = append(events, toolEvents("c", "Bash", true, `{}`)...)
	if _, err := consumeKiroEvents(eventSource(events), withSingleToolCall(log.callback())); err != nil {
		t.Fatal(err)
	}
	log.expect(t, "start:a:Write", "use:a", "stop:")
}

func TestOutputLimitSendsAStreamedCallWhole(t *testing.T) {
	parts := splitEvery(longToolArgs, 100)
	run := func(maxTokens int, stops []string, events []kiroStreamEvent) *toolStreamLog {
		t.Helper()
		var log toolStreamLog
		payload := &KiroPayload{StopSequences: stops}
		if maxTokens > 0 {
			payload.InferenceConfig = &InferenceConfig{MaxTokens: maxTokens}
		}
		limiter := newOutputLimiter(t.Context(), payload, log.callback())
		_, err := consumeKiroEvents(eventSource(events), limiter.callback())
		if err != nil {
			t.Fatal(err)
		}
		limiter.finish()
		return &log
	}
	call := toolEvents("a", "Write", true, parts...)
	//! The budget runs out inside the call: it still arrives whole, and nothing follows it.
	log := run(20, nil, append(append([]kiroStreamEvent{textEvent("Hi.")}, call...), textEvent("after")))
	log.expect(t, "text:Hi.", "start:a:Write", "use:a", "stop:max_tokens")
	if log.args["a"] != longToolArgs {
		t.Fatal("the call was cut")
	}
	log = run(0, []string{"END"}, append([]kiroStreamEvent{textEvent("Hi. END")}, call...))
	log.expect(t, "text:Hi. ", "stop:stop_sequence")
}

func TestCustomToolInputDecodesAnySplit(t *testing.T) {
	want := "*** Begin Patch\n+\"quoted\" \\ back\t日本 😀 \u2028 é end\n"
	encoded, _ := json.Marshal(want)
	escaped := `"` + strings.NewReplacer("😀", `\ud83d\ude00`, "日", `\u65e5`).Replace(string(encoded[1:len(encoded)-1])) + `"`
	for _, value := range []string{string(encoded), escaped} {
		raw := `{ "input" : ` + value + ` }`
		for size := 1; size <= len(raw); size++ {
			var input customToolInput
			got := ""
			for _, part := range splitEvery(raw, size) {
				got += input.push(part)
			}
			if got != want || input.finish(want) != "" {
				t.Fatalf("size %d: got %q", size, got)
			}
		}
	}
	//! A lone surrogate half decodes to U+FFFD, as encoding/json does, and the closing quote still counts.
	var lone customToolInput
	if got := lone.push(`{"input":"a\ud83d"}`); got != "a\uFFFD" || !lone.done {
		t.Fatalf("lone surrogate: %q, done %t", got, lone.done)
	}
	//! Another shape is not guessed at; the text arrives when the call is complete.
	var other customToolInput
	if got := other.push(`{"note":"x","input":"y"}`); got != "" || other.finish("y") != "y" {
		t.Fatalf("other shape streamed %q", got)
	}
}

// toolStreamUpstream answers with a long call to the first declared tool, as fragments.
func toolStreamUpstream(t *testing.T, name, args, stopReason string, stop bool) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		frames := [][]byte{awsEventStreamFrame(t, "assistantResponseEvent", map[string]interface{}{"content": "On it."})}
		for _, event := range toolEvents("tooluse_1", name, stop, splitEvery(args, 100)...) {
			frames = append(frames, awsEventStreamFrame(t, event.Type, event.Event))
		}
		writeKiroEvents(t, w, stopReason, frames...)
	}
}

func postJSON(h *Handler, path, body string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, path, strings.NewReader(body)))
	return rec
}

const (
	claudeWriteBody = `{"model":"claude-sonnet-4.5","max_tokens":4096,"stream":true,"messages":[{"role":"user","content":"write it"}],"tools":[{"name":"Write","input_schema":{"type":"object","properties":{"path":{"type":"string"},"content":{"type":"string"}}}}]}`
	chatWriteBody   = `{"model":"claude-sonnet-4.5","stream":true,"messages":[{"role":"user","content":"write it"}],"tools":[{"type":"function","function":{"name":"Write","parameters":{"type":"object","properties":{"path":{"type":"string"},"content":{"type":"string"}}}}}]}`
	respWriteBody   = `{"model":"claude-sonnet-4.5","stream":true,"input":"write it","tools":[{"type":"function","name":"Write","parameters":{"type":"object","properties":{"path":{"type":"string"},"content":{"type":"string"}}}}]}`
	respPatchBody   = `{"model":"claude-sonnet-4.5","stream":true,"input":"patch it","tools":[{"type":"custom","name":"apply_patch","description":"Edit files"}]}`
)

func TestClaudeStreamsToolInput(t *testing.T) {
	run := func(args, stopReason string, stop bool) (deltas []string, stops int, reason interface{}, body string) {
		t.Helper()
		h := newResponsesTestHandler(t, toolStreamUpstream(t, "Write", args, stopReason, stop))
		rec := postJSON(h, "/v1/messages", claudeWriteBody)
		for _, event := range readSSEEvents(t, rec.Body.Bytes()) {
			switch event.name {
			case "content_block_delta":
				if delta := event.data["delta"].(map[string]interface{}); delta["type"] == "input_json_delta" {
					if event.data["index"].(float64) != 1 {
						t.Fatalf("tool delta on block %v", event.data["index"])
					}
					deltas = append(deltas, delta["partial_json"].(string))
				}
			case "content_block_stop":
				stops++
			case "message_delta":
				reason = event.data["delta"].(map[string]interface{})["stop_reason"]
			}
		}
		return deltas, stops, reason, rec.Body.String()
	}
	deltas, stops, reason, _ := run(longToolArgs, "TOOL_USE", true)
	if strings.Join(deltas, "") != longToolArgs || len(deltas) < 3 || stops != 2 || reason != "tool_use" {
		t.Fatalf("deltas %d, stops %d, reason %v", len(deltas), stops, reason)
	}
	deltas, stops, reason, _ = run(longToolArgs[:600], "MAX_TOKENS", false)
	if strings.Join(deltas, "") != longToolArgs[:600] || stops != 2 || reason != "max_tokens" {
		t.Fatalf("cut call: deltas %d, stops %d, reason %v", len(deltas), stops, reason)
	}
	//! A broken stream never closes the call's block, so no client can run it.
	_, stops, reason, body := run(longToolArgs[:600], "", false)
	if stops != 1 || reason != nil || !strings.Contains(body, "event: error") {
		t.Fatalf("broken call: stops %d, reason %v, body %s", stops, reason, body)
	}
}

func TestClaudeRetriesAShortBrokenToolCall(t *testing.T) {
	var bodies []string
	h := newResponsesTestHandler(t, kiroRequestBodies(t, &bodies, func(call int, w http.ResponseWriter) {
		events := toolEvents("tooluse_1", "Write", call > 1, `{"path":"/a"`)
		if call > 1 {
			events = toolEvents("tooluse_2", "Write", true, `{"path":"/a"}`)
		}
		var frames [][]byte
		for _, event := range events {
			frames = append(frames, awsEventStreamFrame(t, event.Type, event.Event))
		}
		writeKiroEvents(t, w, "", frames...)
	}))
	body := postJSON(h, "/v1/messages", claudeWriteBody).Body.String()
	if len(bodies) != 2 || strings.Contains(body, "event: error") || strings.Contains(body, "tooluse_1") || !strings.Contains(body, "tooluse_2") {
		t.Fatalf("%d upstream calls, body %s", len(bodies), body)
	}
}

func TestChatStreamsToolArguments(t *testing.T) {
	run := func(args, stopReason string, stop bool, body string) (arguments string, chunks int, finish interface{}, raw string) {
		t.Helper()
		h := newResponsesTestHandler(t, toolStreamUpstream(t, "Write", args, stopReason, stop))
		raw = postJSON(h, "/v1/chat/completions", body).Body.String()
		for _, line := range strings.Split(raw, "\n") {
			data, ok := strings.CutPrefix(line, "data: {")
			if !ok {
				continue
			}
			var chunk struct {
				Choices []struct {
					Delta struct {
						ToolCalls []struct {
							Index    int     `json:"index"`
							ID       *string `json:"id"`
							Function struct {
								Name      *string `json:"name"`
								Arguments string  `json:"arguments"`
							} `json:"function"`
						} `json:"tool_calls"`
						FunctionCall *struct {
							Name      *string `json:"name"`
							Arguments string  `json:"arguments"`
						} `json:"function_call"`
					} `json:"delta"`
					FinishReason interface{} `json:"finish_reason"`
				} `json:"choices"`
			}
			if err := json.Unmarshal([]byte("{"+data), &chunk); err != nil {
				t.Fatal(err)
			}
			for _, choice := range chunk.Choices {
				if choice.FinishReason != nil {
					finish = choice.FinishReason
				}
				for _, call := range choice.Delta.ToolCalls {
					//! Name and ID come once: clients append every value they get.
					if (chunks == 0) != (call.ID != nil && call.Function.Name != nil) || call.Index != 0 {
						t.Fatalf("chunk %d: id %v, name %v, index %d", chunks, call.ID, call.Function.Name, call.Index)
					}
					chunks++
					arguments += call.Function.Arguments
				}
				if call := choice.Delta.FunctionCall; call != nil {
					if (chunks == 0) != (call.Name != nil) {
						t.Fatalf("function_call chunk %d: name %v", chunks, call.Name)
					}
					chunks++
					arguments += call.Arguments
				}
			}
		}
		return arguments, chunks, finish, raw
	}
	arguments, chunks, finish, _ := run(longToolArgs, "TOOL_USE", true, chatWriteBody)
	if arguments != longToolArgs || chunks < 3 || finish != "tool_calls" {
		t.Fatalf("chunks %d, finish %v", chunks, finish)
	}
	arguments, _, finish, _ = run(longToolArgs[:600], "MAX_TOKENS", false, chatWriteBody)
	if arguments != longToolArgs[:600] || finish != "length" {
		t.Fatalf("cut call finish = %v", finish)
	}
	_, _, finish, raw := run(longToolArgs[:600], "", false, chatWriteBody)
	if finish != nil || strings.Contains(raw, "[DONE]") || !strings.Contains(raw, `"error"`) {
		t.Fatalf("broken call: finish %v, body %s", finish, raw)
	}
	legacy := strings.NewReplacer(`"tools":[{"type":"function","function":{`, `"functions":[{`, `}}}]}`, `}}]}`).Replace(chatWriteBody)
	arguments, chunks, finish, _ = run(longToolArgs, "TOOL_USE", true, legacy)
	if arguments != longToolArgs || chunks < 3 || finish != "function_call" {
		t.Fatalf("legacy function_call: chunks %d, finish %v", chunks, finish)
	}
}

func TestResponsesStreamsToolArguments(t *testing.T) {
	patch := "*** Begin Patch\n" + strings.Repeat("+added \"line\"\n", 60) + "*** End Patch"
	patchJSON, _ := json.Marshal(map[string]string{"input": patch})
	for _, tc := range []struct {
		name, body, tool, args, event, field, want string
	}{
		{"function", respWriteBody, "Write", longToolArgs, "response.function_call_arguments", "arguments", longToolArgs},
		{"custom", respPatchBody, "apply_patch", string(patchJSON), "response.custom_tool_call_input", "input", patch},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := newResponsesTestHandler(t, toolStreamUpstream(t, tc.tool, tc.args, "TOOL_USE", true))
			streamed, deltas, items := "", 0, map[string]int{}
			var final map[string]interface{}
			for _, event := range readSSEEvents(t, postResponses(h, tc.body).Body.Bytes()) {
				switch event.name {
				case tc.event + ".delta":
					streamed += event.data["delta"].(string)
					deltas++
				case tc.event + ".done":
					if event.data[tc.field] != tc.want {
						t.Fatalf("done = %q", event.data[tc.field])
					}
				case "response.output_item.added", "response.output_item.done":
					item := event.data["item"].(map[string]interface{})
					items[event.name+":"+item["type"].(string)+":"+fmt.Sprint(item["id"])]++
				case "response.completed":
					final = event.data["response"].(map[string]interface{})
				}
			}
			if streamed != tc.want || deltas < 3 {
				t.Fatalf("%d deltas, joined %q", deltas, streamed)
			}
			for key, n := range items {
				if n != 1 {
					t.Fatalf("%s sent %d times", key, n)
				}
			}
			output := final["output"].([]interface{})
			if len(output) != 2 || output[1].(map[string]interface{})[tc.field] != tc.want || output[1].(map[string]interface{})["status"] != "completed" {
				t.Fatalf("output = %v", output)
			}
		})
	}
}

func TestResponsesToolCallCutOrBroken(t *testing.T) {
	h := newResponsesTestHandler(t, toolStreamUpstream(t, "Write", longToolArgs[:600], "MAX_TOKENS", false))
	events := readSSEEvents(t, postResponses(h, respWriteBody).Body.Bytes())
	last := events[len(events)-1]
	if last.name != "response.incomplete" {
		t.Fatalf("cut call ends in %s", last.name)
	}
	output := last.data["response"].(map[string]interface{})["output"].([]interface{})
	call := output[1].(map[string]interface{})
	if len(output) != 2 || call["status"] != "incomplete" || call["arguments"] != longToolArgs[:600] {
		t.Fatalf("output = %v", output)
	}

	h = newResponsesTestHandler(t, toolStreamUpstream(t, "Write", longToolArgs[:600], "", false))
	events = readSSEEvents(t, postResponses(h, respWriteBody).Body.Bytes())
	if last := events[len(events)-1]; last.name != "response.failed" {
		t.Fatalf("broken call ends in %s", last.name)
	}
	for _, event := range events {
		if event.name == "response.output_item.done" && event.data["item"].(map[string]interface{})["type"] == "function_call" {
			t.Fatal("a broken call was finished")
		}
	}
}

func TestForcedToolChoiceHoldsTheCall(t *testing.T) {
	h := newResponsesTestHandler(t, toolStreamUpstream(t, "Write", longToolArgs, "TOOL_USE", true))
	body := strings.Replace(claudeWriteBody, `"stream":true`, `"stream":true,"tool_choice":{"type":"any"}`, 1)
	deltas := strings.Count(postJSON(h, "/v1/messages", body).Body.String(), "input_json_delta")
	if deltas != 1 {
		t.Fatalf("%d input deltas, want the whole call in one", deltas)
	}
}
