package proxy

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"kiro-proxy/config"
	"net/http"
	"net/http/httptest"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"
)

func setStructuredToolHistoryForTest(t *testing.T, enabled bool) {
	t.Helper()
	if err := config.Init(tempDBPath(t)); err != nil {
		t.Fatalf("config.Init: %v", err)
	}
	if err := config.UpdateStructuredToolHistory(enabled); err != nil {
		t.Fatalf("UpdateStructuredToolHistory: %v", err)
	}
	resetStructuredToolHistoryRejection()
	t.Cleanup(func() {
		_ = config.UpdateStructuredToolHistory(true)
		resetStructuredToolHistoryRejection()
	})
}

func testOpenAIFunctionTool(name string) OpenAITool {
	tool := OpenAITool{Type: "function"}
	tool.Function.Name = name
	tool.Function.Parameters = map[string]interface{}{"type": "object"}
	return tool
}

func openAIToolLoop(turns int, toolName string) []OpenAIMessage {
	msgs := []OpenAIMessage{{Role: "system", Content: "be an agent"}, {Role: "user", Content: "start a multi-step task"}}
	for i := 0; i < turns; i++ {
		msgs = append(msgs,
			OpenAIMessage{Role: "assistant", Content: fmt.Sprintf("Let me check step %d:", i), ToolCalls: []ToolCall{
				testToolCall(fmt.Sprintf("call_%d", i), toolName, fmt.Sprintf(`{"cmd":"step %d"}`, i)),
			}},
			OpenAIMessage{Role: "tool", ToolCallID: fmt.Sprintf("call_%d", i), Content: fmt.Sprintf("OUTPUT_%d", i)},
		)
	}
	return append(msgs, OpenAIMessage{Role: "user", Content: "keep going"})
}

// assertToolHistoryPaired fails when a structured toolUse or toolResult in history
// lacks its partner in the adjacent turn, which upstream rejects.
func assertToolHistoryPaired(t *testing.T, payload *KiroPayload) {
	t.Helper()
	history := payload.ConversationState.History
	var currentIDs map[string]bool
	if ctx := payload.ConversationState.CurrentMessage.UserInputMessage.UserInputMessageContext; ctx != nil {
		currentIDs = collectToolResultIDs(ctx.ToolResults)
	}
	for i, h := range history {
		if a := h.AssistantResponseMessage; a != nil && len(a.ToolUses) > 0 {
			want := map[string]bool{}
			for _, tu := range a.ToolUses {
				want[tu.ToolUseID] = true
			}
			var got map[string]bool
			if i+1 < len(history) {
				if u := history[i+1].UserInputMessage; u != nil && u.UserInputMessageContext != nil {
					got = collectToolResultIDs(u.UserInputMessageContext.ToolResults)
				}
			} else {
				got = currentIDs
			}
			if fmt.Sprint(got) != fmt.Sprint(want) {
				t.Fatalf("history[%d] toolUses %v not answered by the next turn (%v)", i, want, got)
			}
		}
		if u := h.UserInputMessage; u != nil && u.UserInputMessageContext != nil && len(u.UserInputMessageContext.ToolResults) > 0 {
			if i == 0 || history[i-1].AssistantResponseMessage == nil || len(history[i-1].AssistantResponseMessage.ToolUses) == 0 {
				t.Fatalf("history[%d] carries toolResults without a preceding toolUse turn", i)
			}
		}
	}
}

func TestStructuredToolHistoryDefaultsOn(t *testing.T) {
	if err := config.Init(tempDBPath(t)); err != nil {
		t.Fatalf("config.Init: %v", err)
	}
	if !config.GetStructuredToolHistory() {
		t.Fatal("structured tool history must be on for a fresh install")
	}
}

func TestStructuredToolHistoryKeepsOpenAIToolCalls(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)
	req := &OpenAIRequest{Model: "claude-opus-4.8", Messages: openAIToolLoop(6, "exec_command"), Tools: []OpenAITool{testOpenAIFunctionTool("exec_command")}}
	payload := OpenAIToKiro(req, false)

	calls, results := 0, 0
	for i, h := range payload.ConversationState.History {
		if a := h.AssistantResponseMessage; a != nil {
			if strings.Contains(a.Content, "[Called tool") {
				t.Fatalf("history[%d] narrates a tool call: %q", i, a.Content)
			}
			for _, tu := range a.ToolUses {
				calls++
				if tu.Name != "execCommand" {
					t.Fatalf("history[%d] toolUse name %q, want the declared Kiro name execCommand", i, tu.Name)
				}
			}
		}
		if u := h.UserInputMessage; u != nil {
			if strings.Contains(u.Content, toolResultsContinuationPrefix) {
				t.Fatalf("history[%d] narrates tool results that travel structured: %q", i, u.Content)
			}
			if strings.TrimSpace(u.Content) == "" {
				t.Fatalf("history[%d] user turn has empty content", i)
			}
			if u.UserInputMessageContext != nil {
				results += len(u.UserInputMessageContext.ToolResults)
			}
		}
	}
	if calls != 6 || results != 6 {
		t.Fatalf("structured history kept %d calls and %d results, want 6 and 6", calls, results)
	}
	assertToolHistoryPaired(t, payload)
}

func TestStructuredToolHistoryKeepsClaudeToolUses(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)
	msgs := []ClaudeMessage{{Role: "user", Content: "start"}}
	for i := 0; i < 4; i++ {
		id := fmt.Sprintf("toolu_%d", i)
		msgs = append(msgs,
			ClaudeMessage{Role: "assistant", Content: []interface{}{
				map[string]interface{}{"type": "text", "text": "Let me look:"},
				map[string]interface{}{"type": "tool_use", "id": id, "name": "Bash", "input": map[string]interface{}{"command": "ls"}},
			}},
			ClaudeMessage{Role: "user", Content: []interface{}{
				map[string]interface{}{"type": "tool_result", "tool_use_id": id, "content": fmt.Sprintf("OUT_%d", i)},
			}},
		)
	}
	msgs = append(msgs, ClaudeMessage{Role: "user", Content: "next"})
	payload := ClaudeToKiro(&ClaudeRequest{
		Model: "claude-opus-4.8", Messages: msgs,
		Tools: []ClaudeTool{{Name: "Bash", InputSchema: map[string]interface{}{"type": "object"}}},
	}, false)

	calls := 0
	for _, h := range payload.ConversationState.History {
		if a := h.AssistantResponseMessage; a != nil {
			for _, tu := range a.ToolUses {
				calls++
				if tu.Name != "bash" {
					t.Fatalf("toolUse name %q, want declared Kiro name bash", tu.Name)
				}
			}
		}
	}
	if calls != 4 {
		t.Fatalf("kept %d structured tool calls, want 4", calls)
	}
	assertToolHistoryPaired(t, payload)
}

func TestStructuredToolHistoryOffNarrates(t *testing.T) {
	setStructuredToolHistoryForTest(t, false)
	req := &OpenAIRequest{Model: "claude-opus-4.8", Messages: openAIToolLoop(3, "exec_command"), Tools: []OpenAITool{testOpenAIFunctionTool("exec_command")}}
	payload := OpenAIToKiro(req, false)
	assertNarratedToolHistory(t, payload, "exec_command", 3)
}

func assertNarratedToolHistory(t *testing.T, payload *KiroPayload, toolName string, outputs int) {
	t.Helper()
	var userText strings.Builder
	for i, h := range payload.ConversationState.History {
		if a := h.AssistantResponseMessage; a != nil && len(a.ToolUses) > 0 {
			t.Fatalf("history[%d] retains %d structured toolUses", i, len(a.ToolUses))
		}
		if u := h.UserInputMessage; u != nil {
			if u.UserInputMessageContext != nil && len(u.UserInputMessageContext.ToolResults) > 0 {
				t.Fatalf("history[%d] retains structured toolResults", i)
			}
			userText.WriteString(u.Content + "\n")
		}
	}
	for i := 0; i < outputs; i++ {
		if !strings.Contains(userText.String(), fmt.Sprintf("OUTPUT_%d", i)) {
			t.Fatalf("tool output %d lost from narrated history", i)
		}
	}
	if !strings.Contains(userText.String(), "["+toolName+"]") {
		t.Fatalf("narrated results not attributed to %s", toolName)
	}
}

func TestStructuredToolHistoryNeedsDeclaredTools(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)
	//! Upstream answers TOOL_CONFIG_MISSING for structured tool blocks in a request without tools.
	payload := OpenAIToKiro(&OpenAIRequest{Model: "claude-opus-4.8", Messages: openAIToolLoop(3, "exec_command")}, false)
	assertNarratedToolHistory(t, payload, "exec_command", 3)

	choiceNone := &OpenAIRequest{Model: "claude-opus-4.8", Messages: openAIToolLoop(3, "exec_command"), Tools: []OpenAITool{testOpenAIFunctionTool("exec_command")}, ToolChoice: "none"}
	assertNarratedToolHistory(t, OpenAIToKiro(choiceNone, false), "exec_command", 3)
}

func TestStructuredToolHistoryNarratesUndeclaredToolPairOnly(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)
	msgs := []OpenAIMessage{
		{Role: "user", Content: "start"},
		{Role: "assistant", ToolCalls: []ToolCall{testToolCall("call_old", "removed_tool", `{}`)}},
		{Role: "tool", ToolCallID: "call_old", Content: "OLD_OUTPUT"},
		{Role: "assistant", ToolCalls: []ToolCall{testToolCall("call_new", "read_file", `{"path":"a"}`)}},
		{Role: "tool", ToolCallID: "call_new", Content: "NEW_OUTPUT"},
		{Role: "user", Content: "go on"},
	}
	payload := OpenAIToKiro(&OpenAIRequest{Model: "claude-opus-4.8", Messages: msgs, Tools: []OpenAITool{testOpenAIFunctionTool("read_file")}}, false)

	var narrated, structured bool
	for _, h := range payload.ConversationState.History {
		if a := h.AssistantResponseMessage; a != nil {
			for _, tu := range a.ToolUses {
				if tu.ToolUseID == "call_old" {
					t.Fatalf("undeclared tool call stayed structured")
				}
				if tu.ToolUseID == "call_new" && tu.Name == "readFile" {
					structured = true
				}
			}
		}
		if u := h.UserInputMessage; u != nil && strings.Contains(u.Content, "[removed_tool] OLD_OUTPUT") {
			narrated = true
		}
	}
	if !narrated || !structured {
		t.Fatalf("narrated=%v structured=%v, want the undeclared pair narrated and the declared pair structured", narrated, structured)
	}
	assertToolHistoryPaired(t, payload)
}

func TestStructuredToolHistoryNarratesUnpairedIDs(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)
	msgs := []OpenAIMessage{
		{Role: "user", Content: "start"},
		{Role: "assistant", ToolCalls: []ToolCall{testToolCall("call_a", "read_file", `{}`)}},
		{Role: "tool", ToolCallID: "call_other", Content: "MISMATCHED_OUTPUT"},
		{Role: "assistant", ToolCalls: []ToolCall{testToolCall("call_b", "read_file", `{}`), testToolCall("call_c", "read_file", `{}`)}},
		{Role: "tool", ToolCallID: "call_b", Content: "PARTIAL_OUTPUT"},
		{Role: "user", Content: "interrupted"},
		{Role: "assistant", ToolCalls: []ToolCall{testToolCall("call_d", "read_file", `{}`)}},
		{Role: "user", Content: "never answered"},
	}
	payload := OpenAIToKiro(&OpenAIRequest{Model: "claude-opus-4.8", Messages: msgs, Tools: []OpenAITool{testOpenAIFunctionTool("read_file")}}, false)
	for i, h := range payload.ConversationState.History {
		if a := h.AssistantResponseMessage; a != nil && len(a.ToolUses) > 0 {
			t.Fatalf("history[%d] kept unpaired toolUses %+v", i, a.ToolUses)
		}
		if u := h.UserInputMessage; u != nil && u.UserInputMessageContext != nil && len(u.UserInputMessageContext.ToolResults) > 0 {
			t.Fatalf("history[%d] kept unpaired toolResults", i)
		}
	}
	text, _ := json.Marshal(payload.ConversationState.History)
	for _, want := range []string{"MISMATCHED_OUTPUT", "PARTIAL_OUTPUT"} {
		if !strings.Contains(string(text), want) {
			t.Fatalf("tool output %s lost", want)
		}
	}
}

func TestStructuredToolHistoryKeepsIdenticalResultTurns(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)
	msgs := []OpenAIMessage{{Role: "user", Content: "start"}}
	for i := 0; i < 5; i++ {
		msgs = append(msgs,
			OpenAIMessage{Role: "assistant", ToolCalls: []ToolCall{testToolCall(fmt.Sprintf("c%d", i), "exec_command", `{"cmd":"x"}`)}},
			OpenAIMessage{Role: "tool", ToolCallID: fmt.Sprintf("c%d", i), Content: "SAME_ERROR_OUTPUT"},
		)
	}
	msgs = append(msgs, OpenAIMessage{Role: "user", Content: "final"})
	payload := OpenAIToKiro(&OpenAIRequest{Model: "claude-opus-4.8", Messages: msgs, Tools: []OpenAITool{testOpenAIFunctionTool("exec_command")}}, false)
	//! Collapsing identical narrated turns must never drop a structured result: its toolUse would be orphaned.
	assertToolHistoryPaired(t, payload)
	results := 0
	for _, h := range payload.ConversationState.History {
		if u := h.UserInputMessage; u != nil && u.UserInputMessageContext != nil {
			results += len(u.UserInputMessageContext.ToolResults)
		}
	}
	if results != 5 {
		t.Fatalf("kept %d structured results, want 5", results)
	}
}

func TestStructuredToolHistoryKeepsActiveTurn(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)
	msgs := openAIToolLoop(3, "exec_command")
	msgs = msgs[:len(msgs)-1]
	payload := OpenAIToKiro(&OpenAIRequest{Model: "claude-opus-4.8", Messages: msgs, Tools: []OpenAITool{testOpenAIFunctionTool("exec_command")}}, false)
	ctx := payload.ConversationState.CurrentMessage.UserInputMessage.UserInputMessageContext
	if ctx == nil || len(ctx.ToolResults) != 1 || ctx.ToolResults[0].ToolUseID != "call_2" {
		t.Fatalf("current tool result not structured: %+v", ctx)
	}
	history := payload.ConversationState.History
	if last := history[len(history)-1].AssistantResponseMessage; last == nil || len(last.ToolUses) != 1 || last.ToolUses[0].Name != "execCommand" {
		t.Fatalf("active call must use the declared Kiro name like the rest of history: %+v", last)
	}
	assertToolHistoryPaired(t, payload)
}

func TestStructuredToolHistorySurvivesTruncation(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)
	//! Large call arguments with small results put the truncation cut between a
	//! toolUse turn and the toolResults that answer it.
	bigArgs := fmt.Sprintf(`{"blob":%q}`, strings.Repeat("x", 40*1024))
	msgs := []OpenAIMessage{{Role: "user", Content: "start"}}
	for i := 0; i < 40; i++ {
		msgs = append(msgs,
			OpenAIMessage{Role: "assistant", ToolCalls: []ToolCall{testToolCall(fmt.Sprintf("c%d", i), "exec_command", bigArgs)}},
			OpenAIMessage{Role: "tool", ToolCallID: fmt.Sprintf("c%d", i), Content: fmt.Sprintf("OUT_%d", i)},
		)
	}
	msgs = append(msgs, OpenAIMessage{Role: "user", Content: "keep going"})
	payload := OpenAIToKiro(&OpenAIRequest{Model: "claude-opus-4.8", Messages: msgs, Tools: []OpenAITool{testOpenAIFunctionTool("exec_command")}}, false)

	history := payload.ConversationState.History
	text, _ := json.Marshal(history)
	if !strings.Contains(string(text), truncationPlaceholder) {
		t.Fatal("expected the history to be truncated")
	}
	assertToolHistoryPaired(t, payload)
	if !payloadHasStructuredToolHistory(payload) {
		t.Fatal("pairs that survived truncation intact must stay structured")
	}
	if !strings.Contains(string(text), "OUT_39") {
		t.Fatal("newest tool output lost")
	}
}

func TestStructuredToolHistoryRejectionFlattensForAnHour(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)
	build := func() *KiroPayload {
		return OpenAIToKiro(&OpenAIRequest{Model: "claude-opus-4.8", Messages: openAIToolLoop(2, "exec_command"), Tools: []OpenAITool{testOpenAIFunctionTool("exec_command")}}, false)
	}
	markStructuredToolHistoryRejected()
	assertNarratedToolHistory(t, build(), "exec_command", 2)

	structuredToolHistoryRejectedAt.Store(time.Now().Add(-structuredToolHistoryRejectionTTL - time.Minute).UnixNano())
	if p := build(); !payloadHasStructuredToolHistory(p) {
		t.Fatal("structured history must come back once the rejection expires")
	}
}

func TestFlattenStructuredToolHistoryMatchesNarratedMode(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)
	req := func() *OpenAIRequest {
		msgs := openAIToolLoop(3, "exec_command")
		return &OpenAIRequest{Model: "claude-opus-4.8", Messages: msgs[:len(msgs)-1], Tools: []OpenAITool{testOpenAIFunctionTool("exec_command")}}
	}
	original := OpenAIToKiro(req(), false)
	before, _ := json.Marshal(original.ConversationState.History)
	structured := flattenedToolHistory(original)
	if structured == nil {
		t.Fatal("expected structured history to be flattened")
	}
	if flattenedToolHistory(structured) != nil {
		t.Fatal("a flattened payload has nothing left to flatten")
	}
	//! Account failover and the other endpoints still need the structured history.
	if after, _ := json.Marshal(original.ConversationState.History); string(after) != string(before) {
		t.Fatalf("flattening changed the caller's payload:\n%s\nwant\n%s", after, before)
	}
	if err := config.UpdateStructuredToolHistory(false); err != nil {
		t.Fatal(err)
	}
	narrated := OpenAIToKiro(req(), false)
	got, _ := json.Marshal(structured.ConversationState.History)
	want, _ := json.Marshal(narrated.ConversationState.History)
	if string(got) != string(want) {
		t.Fatalf("flattened history differs from narrated mode:\n got %s\nwant %s", got, want)
	}
}

func newToolHistoryUpstream(t *testing.T, statuses ...int) (*[]KiroPayload, func()) {
	t.Helper()
	if err := config.UpdatePreferredEndpoint("kiro"); err != nil {
		t.Fatal(err)
	}
	if err := config.UpdateEndpointFallback(false); err != nil {
		t.Fatal(err)
	}
	var mu sync.Mutex
	var seen []KiroPayload
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		var p KiroPayload
		_ = json.Unmarshal(body, &p)
		mu.Lock()
		n := len(seen)
		seen = append(seen, p)
		mu.Unlock()
		status := http.StatusOK
		if n < len(statuses) {
			status = statuses[n]
		}
		if status != http.StatusOK {
			w.WriteHeader(status)
			_, _ = w.Write([]byte(`{"message":"Improperly formed request."}`))
			return
		}
		writeFrames(w, awsEventStreamFrame(t, "assistantResponseEvent", map[string]interface{}{"content": "ok"}), meteringFrame(t))
	}))
	oldEndpoints := kiroEndpoints
	kiroEndpoints = []kiroEndpoint{{URL: server.URL, Origin: "AI_EDITOR", Name: "tool-history-test"}}
	oldClient := kiroHttpStore.Load()
	kiroHttpStore.Store(&http.Client{Timeout: 5 * time.Second, Transport: &http.Transport{}})
	return &seen, func() {
		kiroHttpStore.Store(oldClient)
		kiroEndpoints = oldEndpoints
		server.Close()
	}
}

func structuredToolHistoryPayload() *KiroPayload {
	return OpenAIToKiro(&OpenAIRequest{Model: "claude-opus-4.8", Messages: openAIToolLoop(2, "exec_command"), Tools: []OpenAITool{testOpenAIFunctionTool("exec_command")}}, false)
}

func TestKiroBadRequestRetriesWithFlattenedToolHistory(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)
	seen, cleanup := newToolHistoryUpstream(t, http.StatusBadRequest)
	defer cleanup()
	logs := captureLogs(t)

	payload := structuredToolHistoryPayload()
	if !payloadHasStructuredToolHistory(payload) {
		t.Fatal("test payload must carry structured history")
	}
	account := &config.Account{ID: "a", AccessToken: "t", ProfileArn: "arn:aws:codewhisperer:profile/a"}
	var text strings.Builder
	err := CallKiroAPIContext(context.Background(), account, payload, &KiroStreamCallback{OnText: func(s string, _ bool) { text.WriteString(s) }})
	if err != nil {
		t.Fatalf("retry with flattened history failed: %v", err)
	}
	if len(*seen) != 2 {
		t.Fatalf("upstream saw %d requests, want 2", len(*seen))
	}
	if !payloadHasStructuredToolHistory(&(*seen)[0]) || payloadHasStructuredToolHistory(&(*seen)[1]) {
		t.Fatal("expected a structured first attempt and a flattened retry")
	}
	if text.String() != "ok" {
		t.Fatalf("text = %q", text.String())
	}
	if structuredToolHistoryEnabled() {
		t.Fatal("a confirmed rejection must switch structured history off for a while")
	}
	if payloadHasStructuredToolHistory(structuredToolHistoryPayload()) {
		t.Fatal("later requests must flatten directly after a confirmed rejection")
	}
	if want := "narrating tool history for the next 1h\n"; !strings.Contains(logs.String(), want) {
		t.Fatalf("missing %q in logs:\n%s", want, logs)
	}
}

func TestKiroBadRequestWithoutStructuredHistoryIsNotRetried(t *testing.T) {
	setStructuredToolHistoryForTest(t, false)
	seen, cleanup := newToolHistoryUpstream(t, http.StatusBadRequest, http.StatusBadRequest)
	defer cleanup()
	account := &config.Account{ID: "a", AccessToken: "t", ProfileArn: "arn:aws:codewhisperer:profile/a"}
	err := CallKiroAPIContext(context.Background(), account, structuredToolHistoryPayload(), &KiroStreamCallback{})
	if !isUpstreamClientError(err) {
		t.Fatalf("err = %v, want the upstream 400", err)
	}
	if len(*seen) != 1 {
		t.Fatalf("upstream saw %d requests, want 1", len(*seen))
	}
}

func TestKiroBadRequestUnrelatedToToolHistoryIsNotRemembered(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)
	seen, cleanup := newToolHistoryUpstream(t, http.StatusBadRequest, http.StatusBadRequest)
	defer cleanup()
	account := &config.Account{ID: "a", AccessToken: "t", ProfileArn: "arn:aws:codewhisperer:profile/a"}
	err := CallKiroAPIContext(context.Background(), account, structuredToolHistoryPayload(), &KiroStreamCallback{})
	if !isUpstreamClientError(err) {
		t.Fatalf("err = %v, want the upstream 400", err)
	}
	if len(*seen) != 2 {
		t.Fatalf("upstream saw %d requests, want one retry", len(*seen))
	}
	if !structuredToolHistoryEnabled() {
		t.Fatal("a 400 that the flattened retry also gets is not caused by tool history")
	}
}

func TestSettingsToggleStructuredToolHistory(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)
	h := &Handler{}
	rec := httptest.NewRecorder()
	h.apiUpdateSettings(rec, httptest.NewRequest(http.MethodPost, "/admin/api/settings", strings.NewReader(`{"structuredToolHistory":false}`)))
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
	}
	if config.GetStructuredToolHistory() {
		t.Fatal("setting was not saved")
	}
	rec = httptest.NewRecorder()
	h.apiGetSettings(rec, httptest.NewRequest(http.MethodGet, "/admin/api/settings", nil))
	var got map[string]interface{}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if v, ok := got["structuredToolHistory"].(bool); !ok || v {
		t.Fatalf("settings GET structuredToolHistory = %#v, want false", got["structuredToolHistory"])
	}
}

func TestStructuredToolHistoryResponsesNamespaceCall(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)
	prepared, msg := prepareResponsesRequest(&OpenAIResponsesRequest{
		Model: "claude-sonnet-4.5",
		Input: json.RawMessage(`[{"type":"message","role":"user","content":"delegate"},` +
			`{"type":"function_call","call_id":"call_1","namespace":"collaboration","name":"spawn_agent","arguments":"{\"task\":\"x\"}"},` +
			`{"type":"function_call_output","call_id":"call_1","output":"agent a1 started"},` +
			`{"type":"message","role":"user","content":"now wait for it"}]`),
		Tools: []OpenAIResponsesTool{{Type: "namespace", Name: "collaboration", Tools: []OpenAIResponsesTool{
			{Type: "function", Name: "spawn_agent", Parameters: map[string]interface{}{"type": "object"}},
		}}},
	}, nil)
	if msg != "" {
		t.Fatal(msg)
	}
	payload := OpenAIToKiro(&prepared.OpenAIRequest, false)
	found := false
	for _, h := range payload.ConversationState.History {
		if a := h.AssistantResponseMessage; a != nil {
			for _, tu := range a.ToolUses {
				found = tu.ToolUseID == "call_1" && tu.Name == "collaborationSpawnAgent"
			}
		}
	}
	if !found {
		t.Fatalf("namespaced call not kept under its declared Kiro name: %+v", payload.ConversationState.History)
	}
	assertToolHistoryPaired(t, payload)
}

func TestKiroBadRequestRetryFailingForOtherReasonsIsNotRemembered(t *testing.T) {
	for _, status := range []int{http.StatusForbidden, http.StatusTooManyRequests} {
		t.Run(http.StatusText(status), func(t *testing.T) {
			setStructuredToolHistoryForTest(t, true)
			_, cleanup := newToolHistoryUpstream(t, http.StatusBadRequest, status, status, status, status)
			defer cleanup()
			account := &config.Account{ID: "a", AccessToken: "t", ProfileArn: "arn:aws:codewhisperer:profile/a"}
			if err := CallKiroAPIContext(context.Background(), account, structuredToolHistoryPayload(), &KiroStreamCallback{}); err == nil {
				t.Fatal("expected the retry's failure to surface")
			}
			if !structuredToolHistoryEnabled() {
				t.Fatalf("a narrated retry that never reached a stream (HTTP %d) proves nothing about tool history", status)
			}
		})
	}
}

// currentTurnCase is the last assistant turn's tool calls and the tool results the request's
// last user turn sends back. Each result's output is currentTurnOutput(i, id).
type currentTurnCase struct {
	name     string
	answered []string // calls an earlier turn made and answered, before the last assistant turn
	uses     []string // tool call IDs of the last assistant turn
	results  []string // tool call IDs the last user turn answers, in client order
	noTools  bool
	// structured are the client IDs the current turn sends as structured toolResults.
	structured []string
}

func currentTurnOutput(i int, id string) string {
	return fmt.Sprintf("OUTPUT_%d_%s", i, id)
}

var currentTurnCases = []currentTurnCase{
	{name: "result for a call the turn did not make", uses: []string{"call_a"}, results: []string{"call_a", "call_x"}, structured: []string{"call_a"}},
	{name: "repeated result", uses: []string{"call_a"}, results: []string{"call_a", "call_a"}, structured: []string{"call_a"}},
	{name: "result without an id", uses: []string{"call_a"}, results: []string{"call_a", ""}, structured: []string{"call_a"}},
	{name: "result for an earlier answered call", answered: []string{"call_a"}, uses: []string{"call_b"}, results: []string{"call_b", "call_a"}, structured: []string{"call_b"}},
	{name: "repeated call id", uses: []string{"call_a", "call_a"}, results: []string{"call_a"}},
	{name: "no tools declared", uses: []string{"call_a"}, results: []string{"call_a"}, noTools: true},
	{name: "exact answer", uses: []string{"call_a"}, results: []string{"call_a"}, structured: []string{"call_a"}},
	{name: "parallel calls answered out of order", uses: []string{"call_a", "call_b"}, results: []string{"call_b", "call_a"}, structured: []string{"call_a", "call_b"}},
	{name: "partial answer", uses: []string{"call_a", "call_b"}, results: []string{"call_a"}},
	{name: "remapped id", uses: []string{"functions.read:0"}, results: []string{"functions.read:0"}, structured: []string{"functions.read:0"}},
	{name: "remapped id beside an extra result", uses: []string{"functions.read:0"}, results: []string{"functions.read:0", "functions.read:1"}, structured: []string{"functions.read:0"}},
}

func currentTurnClaudePayload(c currentTurnCase) *KiroPayload {
	use := func(id string) interface{} {
		return map[string]interface{}{"type": "tool_use", "id": id, "name": "read_file", "input": map[string]interface{}{}}
	}
	result := func(id, output string) interface{} {
		return map[string]interface{}{"type": "tool_result", "tool_use_id": id, "content": output}
	}
	msgs := []ClaudeMessage{{Role: "user", Content: "start"}}
	for _, id := range c.answered {
		msgs = append(msgs,
			ClaudeMessage{Role: "assistant", Content: []interface{}{use(id)}},
			ClaudeMessage{Role: "user", Content: []interface{}{result(id, "EARLIER_"+id)}},
		)
	}
	var uses, results []interface{}
	for _, id := range c.uses {
		uses = append(uses, use(id))
	}
	for i, id := range c.results {
		results = append(results, result(id, currentTurnOutput(i, id)))
	}
	msgs = append(msgs, ClaudeMessage{Role: "assistant", Content: uses}, ClaudeMessage{Role: "user", Content: results})
	req := &ClaudeRequest{Model: "claude-sonnet-4.5", MaxTokens: 100, Messages: msgs}
	if !c.noTools {
		req.Tools = []ClaudeTool{{Name: "read_file", InputSchema: map[string]interface{}{"type": "object"}}}
	}
	return ClaudeToKiro(req, false)
}

func currentTurnOpenAIPayload(c currentTurnCase) *KiroPayload {
	msgs := []OpenAIMessage{{Role: "user", Content: "start"}}
	for _, id := range c.answered {
		msgs = append(msgs,
			OpenAIMessage{Role: "assistant", ToolCalls: []ToolCall{testToolCall(id, "read_file", `{}`)}},
			OpenAIMessage{Role: "tool", ToolCallID: id, Content: "EARLIER_" + id},
		)
	}
	var calls []ToolCall
	for _, id := range c.uses {
		calls = append(calls, testToolCall(id, "read_file", `{}`))
	}
	msgs = append(msgs, OpenAIMessage{Role: "assistant", ToolCalls: calls})
	for i, id := range c.results {
		msgs = append(msgs, OpenAIMessage{Role: "tool", ToolCallID: id, Content: currentTurnOutput(i, id)})
	}
	req := &OpenAIRequest{Model: "claude-sonnet-4.5", Messages: msgs}
	if !c.noTools {
		req.Tools = []OpenAITool{testOpenAIFunctionTool("read_file")}
	}
	return OpenAIToKiro(req, false)
}

func currentTurnResponsesPayload(t *testing.T, c currentTurnCase) *KiroPayload {
	t.Helper()
	call := func(id string) map[string]interface{} {
		return map[string]interface{}{"type": "function_call", "call_id": id, "name": "read_file", "arguments": "{}"}
	}
	output := func(id, text string) map[string]interface{} {
		return map[string]interface{}{"type": "function_call_output", "call_id": id, "output": text}
	}
	items := []map[string]interface{}{{"type": "message", "role": "user", "content": "start"}}
	for _, id := range c.answered {
		items = append(items, call(id), output(id, "EARLIER_"+id))
	}
	for _, id := range c.uses {
		items = append(items, call(id))
	}
	for i, id := range c.results {
		items = append(items, output(id, currentTurnOutput(i, id)))
	}
	input, err := json.Marshal(items)
	if err != nil {
		t.Fatal(err)
	}
	req := &OpenAIResponsesRequest{Model: "claude-sonnet-4.5", Input: input}
	if !c.noTools {
		req.Tools = []OpenAIResponsesTool{{Type: "function", Name: "read_file", Parameters: map[string]interface{}{"type": "object"}}}
	}
	prepared, msg := prepareResponsesRequest(req, nil)
	if msg != "" {
		t.Fatalf("prepareResponsesRequest: %s", msg)
	}
	return OpenAIToKiro(&prepared.OpenAIRequest, false)
}

// currentToolResultIDs returns the IDs of the current turn's structured toolResults, in order.
func currentToolResultIDs(payload *KiroPayload) []string {
	var ids []string
	if ctx := payload.ConversationState.CurrentMessage.UserInputMessage.UserInputMessageContext; ctx != nil {
		for _, tr := range ctx.ToolResults {
			ids = append(ids, tr.ToolUseID)
		}
	}
	return ids
}

// assertCurrentToolResultsAnswerLastTurn fails when the current turn's structured toolResults and
// the toolUses of the last history turn are not the same distinct, non-empty IDs, in either
// request body Kiro takes: generateAssistantResponse, or CreateResponse, where every
// function_call_output needs an earlier function_call with its ID.
func assertCurrentToolResultsAnswerLastTurn(t *testing.T, payload *KiroPayload) {
	t.Helper()
	results := currentToolResultIDs(payload)
	var uses []string
	if history := payload.ConversationState.History; len(history) > 0 {
		if last := history[len(history)-1].AssistantResponseMessage; last != nil {
			for _, tu := range last.ToolUses {
				uses = append(uses, tu.ToolUseID)
			}
		}
	}
	sortedResults, sortedUses := append([]string(nil), results...), append([]string(nil), uses...)
	sort.Strings(sortedResults)
	sort.Strings(sortedUses)
	if fmt.Sprint(sortedResults) != fmt.Sprint(sortedUses) {
		t.Fatalf("current toolResults %q do not answer the last turn's toolUses %q", results, uses)
	}
	for i, id := range sortedUses {
		if id == "" || i > 0 && sortedUses[i-1] == id {
			t.Fatalf("last turn's toolUses %q repeat an ID or have an empty one", uses)
		}
	}
	assertToolHistoryPaired(t, payload)

	input := buildKiroResponsesRequest(payload).Input
	open := map[string]int{}
	for i, item := range input {
		id, _ := item["call_id"].(string)
		switch item["type"] {
		case "function_call":
			open[id]++
		case "function_call_output":
			if open[id] == 0 {
				t.Fatalf("CreateResponse input[%d] answers call %q that no earlier function_call waits for: %v", i, id, input)
			}
			open[id]--
		}
	}
	for id, n := range open {
		if n > 0 {
			t.Fatalf("CreateResponse function_call %q has no function_call_output", id)
		}
	}
}

// assertTextCarries fails unless the current turn's text and the CreateResponse input both hold
// each of outputs.
func assertTextCarries(t *testing.T, payload *KiroPayload, outputs ...string) {
	t.Helper()
	content := payload.ConversationState.CurrentMessage.UserInputMessage.Content
	raw, _ := json.Marshal(buildKiroResponsesRequest(payload).Input)
	for _, out := range outputs {
		if !strings.Contains(content, out) {
			t.Fatalf("%s missing from the current turn's text %q", out, content)
		}
		if !strings.Contains(string(raw), out) {
			t.Fatalf("%s missing from the CreateResponse input %s", out, raw)
		}
	}
}

// assertCurrentTurnPaired checks that the current turn sends exactly the results that answer the
// last assistant turn's calls as structured toolResults, that every other result still reaches
// the model as text, and that the CreateResponse input never answers a call nobody made.
func assertCurrentTurnPaired(t *testing.T, payload *KiroPayload, c currentTurnCase) {
	t.Helper()
	var want []string
	for _, id := range c.structured {
		want = append(want, kiroToolUseID(id))
	}
	if ctx := payload.ConversationState.CurrentMessage.UserInputMessage.UserInputMessageContext; ctx != nil && c.noTools {
		t.Fatalf("a request without tools sent tool context %+v", ctx)
	}
	if got := currentToolResultIDs(payload); fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("structured toolResults %q, want %q", got, want)
	}
	assertCurrentToolResultsAnswerLastTurn(t, payload)
	var outputs []string
	for i, id := range c.results {
		outputs = append(outputs, currentTurnOutput(i, id))
	}
	assertTextCarries(t, payload, outputs...)
}

// Kiro answers 400 (TOOL_USE_RESULT_MISMATCH, "Invalid tool use format") when the current turn's
// toolResults do not answer exactly the calls of the assistant turn before it, and
// TOOL_CONFIG_MISSING for structured tool blocks in a request without tools.
func TestCurrentToolResultsPairWithLastAssistantTurn(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)
	for _, c := range currentTurnCases {
		t.Run(c.name, func(t *testing.T) {
			t.Run("claude", func(t *testing.T) { assertCurrentTurnPaired(t, currentTurnClaudePayload(c), c) })
			t.Run("openai chat", func(t *testing.T) { assertCurrentTurnPaired(t, currentTurnOpenAIPayload(c), c) })
			t.Run("openai responses", func(t *testing.T) { assertCurrentTurnPaired(t, currentTurnResponsesPayload(t, c), c) })
		})
	}
}

func TestCurrentToolResultImageSurvivesNarration(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)
	const imgData = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
	image := map[string]interface{}{"type": "image", "source": map[string]interface{}{"type": "base64", "media_type": "image/png", "data": imgData}}
	payload := ClaudeToKiro(&ClaudeRequest{
		Model: "claude-sonnet-4.5", MaxTokens: 100,
		Tools: []ClaudeTool{{Name: "read_file", InputSchema: map[string]interface{}{"type": "object"}}},
		Messages: []ClaudeMessage{
			{Role: "user", Content: "read both"},
			{Role: "assistant", Content: []interface{}{map[string]interface{}{"type": "tool_use", "id": "call_a", "name": "read_file", "input": map[string]interface{}{}}}},
			{Role: "user", Content: []interface{}{
				map[string]interface{}{"type": "tool_result", "tool_use_id": "call_a", "content": "TEXT_A"},
				map[string]interface{}{"type": "tool_result", "tool_use_id": "call_x", "content": []interface{}{image}},
			}},
		},
	}, false)
	current := payload.ConversationState.CurrentMessage.UserInputMessage
	if ctx := current.UserInputMessageContext; ctx == nil || len(ctx.ToolResults) != 1 || ctx.ToolResults[0].ToolUseID != "call_a" {
		t.Fatalf("want only call_a structured, got %+v", current.UserInputMessageContext)
	}
	if len(current.Images) != 1 || current.Images[0].Source.Bytes != imgData {
		t.Fatalf("image of the unpaired result lost: %+v", current.Images)
	}
	if !strings.Contains(current.Content, toolResultImagePlaceholder) {
		t.Fatalf("unpaired image result not narrated: %q", current.Content)
	}
	raw, _ := json.Marshal(buildKiroResponsesRequest(payload).Input)
	if !strings.Contains(string(raw), "input_image") || !strings.Contains(string(raw), toolResultImagePlaceholder) {
		t.Fatalf("CreateResponse input lost the unpaired image result: %s", raw)
	}
}

// With the Tool History setting off, earlier tool turns are narrated, but the turn the current
// results answer stays structured and must pair the same way.
func TestCurrentToolResultsPairWithStructuredHistoryOff(t *testing.T) {
	setStructuredToolHistoryForTest(t, false)
	for _, c := range currentTurnCases {
		t.Run(c.name, func(t *testing.T) {
			t.Run("claude", func(t *testing.T) { assertCurrentTurnPaired(t, currentTurnClaudePayload(c), c) })
			t.Run("openai chat", func(t *testing.T) { assertCurrentTurnPaired(t, currentTurnOpenAIPayload(c), c) })
			t.Run("openai responses", func(t *testing.T) { assertCurrentTurnPaired(t, currentTurnResponsesPayload(t, c), c) })
		})
	}
}

// The narrated retry after Kiro rejects structured history keeps the current turn as it was.
func TestFlattenedToolHistoryKeepsCurrentToolResultsPaired(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)
	flattened := 0
	for _, c := range currentTurnCases {
		t.Run(c.name, func(t *testing.T) {
			for _, format := range []struct {
				name    string
				payload *KiroPayload
			}{
				{"claude", currentTurnClaudePayload(c)},
				{"openai chat", currentTurnOpenAIPayload(c)},
				{"openai responses", currentTurnResponsesPayload(t, c)},
			} {
				flat := flattenedToolHistory(format.payload)
				if flat == nil {
					continue
				}
				flattened++
				t.Run(format.name, func(t *testing.T) {
					if payloadHasStructuredToolHistory(flat) {
						t.Fatalf("flattened history still structured: %s", mustJSON(t, flat.ConversationState.History))
					}
					assertCurrentTurnPaired(t, flat, c)
				})
			}
		})
	}
	if flattened == 0 {
		t.Fatal("no case had structured history to flatten")
	}
}

// CreateResponse carries the structured results as function_call_output items and takes their
// summary out of the user text; the client's text, the narrated unpaired results and the
// tool_choice directive stay.
func TestCreateResponseKeepsTextBesideMixedToolResults(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)
	payload := ClaudeToKiro(&ClaudeRequest{
		Model: "claude-sonnet-4.5", MaxTokens: 100,
		Tools:      []ClaudeTool{{Name: "read_file", InputSchema: map[string]interface{}{"type": "object"}}},
		ToolChoice: map[string]interface{}{"type": "any"},
		Messages: []ClaudeMessage{
			{Role: "user", Content: "read it"},
			{Role: "assistant", Content: []interface{}{map[string]interface{}{"type": "tool_use", "id": "call_a", "name": "read_file", "input": map[string]interface{}{}}}},
			{Role: "user", Content: []interface{}{
				map[string]interface{}{"type": "tool_result", "tool_use_id": "call_a", "content": "ANSWER_OUTPUT"},
				map[string]interface{}{"type": "tool_result", "tool_use_id": "call_x", "content": "EXTRA_OUTPUT"},
				map[string]interface{}{"type": "text", "text": "Now explain."},
			}},
		},
	}, false)
	assertCurrentToolResultsAnswerLastTurn(t, payload)
	if ids := currentToolResultIDs(payload); fmt.Sprint(ids) != "[call_a]" {
		t.Fatalf("structured toolResults %q, want [call_a]", ids)
	}
	directive := toolChoiceDirective("any", "")
	content := payload.ConversationState.CurrentMessage.UserInputMessage.Content
	for _, want := range []string{"Now explain.", "EXTRA_OUTPUT", "ANSWER_OUTPUT", directive} {
		if !strings.Contains(content, want) {
			t.Fatalf("generateAssistantResponse text lost %q: %q", want, content)
		}
	}
	input := buildKiroResponsesRequest(payload).Input
	output, last := input[len(input)-2], input[len(input)-1]
	if output["type"] != "function_call_output" || output["call_id"] != "call_a" || output["output"] != "ANSWER_OUTPUT" {
		t.Fatalf("structured result item = %v", output)
	}
	text, _ := last["content"].(string)
	if !strings.HasPrefix(text, "Now explain.") || !strings.Contains(text, "EXTRA_OUTPUT") || !strings.HasSuffix(text, directive) || strings.Contains(text, "ANSWER_OUTPUT") {
		t.Fatalf("CreateResponse user text = %q", text)
	}
}

// A structured result with no text has the stand-in for its summary; CreateResponse drops the
// stand-in and keeps the narrated unpaired result.
func TestEmptyPairedToolResultBesideUnpairedResult(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)
	payload := ClaudeToKiro(&ClaudeRequest{
		Model: "claude-sonnet-4.5", MaxTokens: 100,
		Tools: []ClaudeTool{{Name: "read_file", InputSchema: map[string]interface{}{"type": "object"}}},
		Messages: []ClaudeMessage{
			{Role: "user", Content: "read it"},
			{Role: "assistant", Content: []interface{}{map[string]interface{}{"type": "tool_use", "id": "call_a", "name": "read_file", "input": map[string]interface{}{}}}},
			{Role: "user", Content: []interface{}{
				map[string]interface{}{"type": "tool_result", "tool_use_id": "call_a", "content": ""},
				map[string]interface{}{"type": "tool_result", "tool_use_id": "call_x", "content": "UNPAIRED_OUTPUT"},
			}},
		},
	}, false)
	assertCurrentToolResultsAnswerLastTurn(t, payload)
	if ids := currentToolResultIDs(payload); fmt.Sprint(ids) != "[call_a]" {
		t.Fatalf("structured toolResults %q, want [call_a]", ids)
	}
	assertTextCarries(t, payload, "UNPAIRED_OUTPUT")
	input := buildKiroResponsesRequest(payload).Input
	output, last := input[len(input)-2], input[len(input)-1]
	if output["type"] != "function_call_output" || output["call_id"] != "call_a" || output["output"] != "" {
		t.Fatalf("structured result item = %v", output)
	}
	if text, _ := last["content"].(string); strings.Contains(text, minimalFallbackUserContent) {
		t.Fatalf("CreateResponse user text kept the stand-in: %q", text)
	}
}

// Truncation keeps the newest turns but drops the assistant turns at the head of what it keeps.
// When every kept turn is an assistant turn, the call the current results answer goes too.
func TestTruncationNarratesCurrentToolResultsWhoseCallItCut(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)
	huge := strings.Repeat("x", maxPayloadBytes+1024)
	claude := ClaudeToKiro(&ClaudeRequest{
		Model: "claude-sonnet-4.5", MaxTokens: 100,
		Tools: []ClaudeTool{{Name: "read_file", InputSchema: map[string]interface{}{"type": "object"}}},
		Messages: []ClaudeMessage{
			{Role: "user", Content: huge},
			{Role: "assistant", Content: "first"},
			{Role: "assistant", Content: "second"},
			{Role: "assistant", Content: "third"},
			{Role: "assistant", Content: []interface{}{map[string]interface{}{"type": "tool_use", "id": "call_a", "name": "read_file", "input": map[string]interface{}{}}}},
			{Role: "user", Content: []interface{}{map[string]interface{}{"type": "tool_result", "tool_use_id": "call_a", "content": "CUT_CALL_OUTPUT"}}},
		},
	}, false)
	openai := OpenAIToKiro(&OpenAIRequest{
		Model: "claude-sonnet-4.5",
		Tools: []OpenAITool{testOpenAIFunctionTool("read_file")},
		Messages: []OpenAIMessage{
			{Role: "user", Content: huge},
			{Role: "assistant", Content: "first"},
			{Role: "assistant", Content: "second"},
			{Role: "assistant", Content: "third"},
			{Role: "assistant", ToolCalls: []ToolCall{testToolCall("call_a", "read_file", `{}`)}},
			{Role: "tool", ToolCallID: "call_a", Content: "CUT_CALL_OUTPUT"},
		},
	}, false)
	for _, format := range []struct {
		name    string
		payload *KiroPayload
	}{{"claude", claude}, {"openai chat", openai}} {
		t.Run(format.name, func(t *testing.T) {
			if !strings.Contains(string(mustJSON(t, format.payload.ConversationState.History)), truncationPlaceholder) {
				t.Fatal("history was not truncated")
			}
			assertCurrentToolResultsAnswerLastTurn(t, format.payload)
			assertTextCarries(t, format.payload, "CUT_CALL_OUTPUT")
			content := format.payload.ConversationState.CurrentMessage.UserInputMessage.Content
			if !strings.Contains(content, "[read_file] CUT_CALL_OUTPUT") {
				t.Fatalf("result not narrated under the client's tool name: %q", content)
			}
		})
	}
}

// With turns that alternate, what truncation keeps starts with a user turn before the call the
// current results answer, so that call and its results stay structured.
func TestTruncationKeepsTheCallTheCurrentToolResultsAnswer(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)
	use := func(id string) []interface{} {
		return []interface{}{map[string]interface{}{"type": "tool_use", "id": id, "name": "read_file", "input": map[string]interface{}{}}}
	}
	result := func(id, output string) []interface{} {
		return []interface{}{map[string]interface{}{"type": "tool_result", "tool_use_id": id, "content": output}}
	}
	payload := ClaudeToKiro(&ClaudeRequest{
		Model: "claude-sonnet-4.5", MaxTokens: 100,
		Tools: []ClaudeTool{{Name: "read_file", InputSchema: map[string]interface{}{"type": "object"}}},
		Messages: []ClaudeMessage{
			{Role: "user", Content: "start"},
			{Role: "assistant", Content: use("call_0")},
			{Role: "user", Content: result("call_0", strings.Repeat("x", maxPayloadBytes+1024))},
			{Role: "assistant", Content: use("call_1")},
			{Role: "user", Content: result("call_1", "small")},
			{Role: "assistant", Content: "noted"},
			{Role: "user", Content: "go on"},
			{Role: "assistant", Content: use("call_a")},
			{Role: "user", Content: result("call_a", "ACTIVE_OUTPUT")},
		},
	}, false)
	if !strings.Contains(string(mustJSON(t, payload.ConversationState.History)), truncationPlaceholder) {
		t.Fatal("history was not truncated")
	}
	if ids := currentToolResultIDs(payload); fmt.Sprint(ids) != "[call_a]" {
		t.Fatalf("structured toolResults %q, want [call_a]", ids)
	}
	assertCurrentToolResultsAnswerLastTurn(t, payload)
	assertTextCarries(t, payload, "ACTIVE_OUTPUT")
}

// Kiro history cannot open with an assistant turn, so translation drops one; tool results that
// answer it have no call left and travel as text.
func TestOpenAILeadingAssistantToolCallIsNarrated(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)
	payload := OpenAIToKiro(&OpenAIRequest{
		Model: "claude-sonnet-4.5",
		Tools: []OpenAITool{testOpenAIFunctionTool("read_file")},
		Messages: []OpenAIMessage{
			{Role: "assistant", ToolCalls: []ToolCall{testToolCall("call_a", "read_file", `{}`)}},
			{Role: "tool", ToolCallID: "call_a", Content: "LEADING_CALL_OUTPUT"},
		},
	}, false)
	if ids := currentToolResultIDs(payload); len(ids) != 0 {
		t.Fatalf("structured toolResults %q answer a dropped call", ids)
	}
	assertCurrentToolResultsAnswerLastTurn(t, payload)
	assertTextCarries(t, payload, "[read_file] LEADING_CALL_OUTPUT")
}

func TestCurrentToolResultsMatchLastAssistantIsExact(t *testing.T) {
	turn := func(ids ...string) []KiroHistoryMessage {
		var uses []KiroToolUse
		for _, id := range ids {
			uses = append(uses, KiroToolUse{ToolUseID: id, Name: "read_file"})
		}
		return []KiroHistoryMessage{{UserInputMessage: &KiroUserInputMessage{Content: "go"}}, {AssistantResponseMessage: &KiroAssistantResponseMessage{ToolUses: uses}}}
	}
	set := func(ids ...string) map[string]bool {
		out := map[string]bool{}
		for _, id := range ids {
			out[id] = true
		}
		return out
	}
	for _, c := range []struct {
		name    string
		history []KiroHistoryMessage
		results map[string]bool
		want    bool
	}{
		{"exact", turn("a", "b"), set("b", "a"), true},
		{"extra result", turn("a"), set("a", "x"), false},
		{"missing result", turn("a", "b"), set("a"), false},
		{"repeated call id", turn("a", "a"), set("a"), false},
		{"call without id", turn(""), set(""), false},
		{"no call", turn(), set("a"), false},
		{"no results", turn("a"), nil, false},
	} {
		if got := currentToolResultsMatchLastAssistant(c.history, c.results); got != c.want {
			t.Errorf("%s: currentToolResultsMatchLastAssistant = %v, want %v", c.name, got, c.want)
		}
	}
}

// ClaudeToKiro drops a leading assistant turn before the system priming goes in; tool results
// answering it are narrated under the tool's name all the same, as OpenAIToKiro does.
func TestClaudeLeadingAssistantToolCallIsNarratedByName(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)
	for _, system := range []string{"", "be brief"} {
		t.Run(fmt.Sprintf("system %q", system), func(t *testing.T) {
			payload := ClaudeToKiro(&ClaudeRequest{
				Model: "claude-sonnet-4.5", MaxTokens: 100, System: system,
				Tools: []ClaudeTool{{Name: "read_file", InputSchema: map[string]interface{}{"type": "object"}}},
				Messages: []ClaudeMessage{
					{Role: "assistant", Content: []interface{}{map[string]interface{}{"type": "tool_use", "id": "call_a", "name": "read_file", "input": map[string]interface{}{}}}},
					{Role: "user", Content: []interface{}{map[string]interface{}{"type": "tool_result", "tool_use_id": "call_a", "content": "LEADING_OUTPUT"}}},
				},
			}, false)
			if ids := currentToolResultIDs(payload); len(ids) != 0 {
				t.Fatalf("structured toolResults %q answer a dropped call", ids)
			}
			assertCurrentToolResultsAnswerLastTurn(t, payload)
			assertTextCarries(t, payload, "[read_file] LEADING_OUTPUT")
			//! The priming is unchanged: the leading assistant turn does not follow it.
			if want := map[bool]int{true: 0, false: 2}[system == ""]; len(payload.ConversationState.History) != want {
				t.Fatalf("history has %d turns, want %d: %s", len(payload.ConversationState.History), want, mustJSON(t, payload.ConversationState.History))
			}
		})
	}
}

// Truncation narrates the results it cut from their call under the tool's client name, whether
// or not structured tool history renamed that call to its declared Kiro name.
func TestTruncationNarrationNamesTheClientTool(t *testing.T) {
	for _, structured := range []bool{true, false} {
		t.Run(fmt.Sprintf("structured history %v", structured), func(t *testing.T) {
			setStructuredToolHistoryForTest(t, structured)
			payload := ClaudeToKiro(&ClaudeRequest{
				Model: "claude-sonnet-4.5", MaxTokens: 100,
				Tools: []ClaudeTool{
					{Name: "get_weather", InputSchema: map[string]interface{}{"type": "object"}},
					{Name: "getWeather", InputSchema: map[string]interface{}{"type": "object"}},
				},
				Messages: []ClaudeMessage{
					{Role: "user", Content: strings.Repeat("x", maxPayloadBytes+1024)},
					{Role: "assistant", Content: "first"},
					{Role: "assistant", Content: "second"},
					{Role: "assistant", Content: "third"},
					{Role: "assistant", Content: []interface{}{map[string]interface{}{"type": "tool_use", "id": "call_a", "name": "getWeather", "input": map[string]interface{}{}}}},
					{Role: "user", Content: []interface{}{map[string]interface{}{"type": "tool_result", "tool_use_id": "call_a", "content": "WEATHER_OUTPUT"}}},
				},
			}, false)
			if got := fmt.Sprint(payload.ToolNameMap); got != "map[getWeather:get_weather getWeather2:getWeather]" {
				t.Fatalf("ToolNameMap = %s, want the colliding names renamed", got)
			}
			assertCurrentToolResultsAnswerLastTurn(t, payload)
			content := payload.ConversationState.CurrentMessage.UserInputMessage.Content
			if !strings.Contains(content, "[getWeather] WEATHER_OUTPUT") {
				t.Fatalf("result not narrated under the client's tool name getWeather: %q", content)
			}
		})
	}
}

// TestNoNarratedRetryAfterOutput: a second request would repeat the text the client already has.
func TestNoNarratedRetryAfterOutput(t *testing.T) {
	calls := 0
	newResponsesTestHandler(t, func(w http.ResponseWriter, _ *http.Request) {
		calls++
		_, _ = w.Write(awsEventStreamFrame(t, "assistantResponseEvent", map[string]interface{}{"content": "half an answer"}))
		_, _ = w.Write(awsEventStreamFrameWithHeaders(t, map[string]string{":message-type": "exception", ":exception-type": "ValidationException"}, map[string]interface{}{"message": "invalid parameter"}))
	})
	if err := config.UpdateStructuredToolHistory(true); err != nil {
		t.Fatal(err)
	}
	resetStructuredToolHistoryRejection()
	payload := structuredToolHistoryPayload()
	if !payloadHasStructuredToolHistory(payload) {
		t.Fatal("the payload has no structured tool history")
	}
	var text strings.Builder
	err := CallKiroAPIContext(t.Context(), domainTestAccount(), payload, &KiroStreamCallback{OnText: func(part string, _ bool) { text.WriteString(part) }})
	if !isUpstreamBadRequest(err) || calls != 1 || text.String() != "half an answer" {
		t.Fatalf("calls %d, text %q, err %v", calls, text.String(), err)
	}
}
