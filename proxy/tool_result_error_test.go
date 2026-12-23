package proxy

import (
	"encoding/json"
	"strings"
	"testing"
)

const failedToolTurns = `"messages":[
	{"role":"user","content":"read a, then b"},
	{"role":"assistant","content":[{"type":"tool_use","id":"toolu_a","name":"Read","input":{"path":"a"}}]},
	{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_a","is_error":true,"content":"no such file a"}]},
	{"role":"assistant","content":[{"type":"tool_use","id":"toolu_b","name":"Read","input":{"path":"b"}},{"type":"tool_use","id":"toolu_c","name":"Read","input":{"path":"c"}}]},
	{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_b","is_error":true,"content":[{"type":"text","text":"no such file b"}]},{"type":"tool_result","tool_use_id":"toolu_c","is_error":false,"content":"fine"}]}]}`

func failedToolPayload(t *testing.T, withTools bool) *KiroPayload {
	t.Helper()
	tools := ""
	if withTools {
		tools = `"tools":[{"name":"Read","description":"Read a file","input_schema":{"type":"object","properties":{"path":{"type":"string"}}}}],`
	}
	var req ClaudeRequest
	if err := json.Unmarshal([]byte(`{"model":"claude-sonnet-4.5","max_tokens":100,`+tools+failedToolTurns), &req); err != nil {
		t.Fatal(err)
	}
	return ClaudeToKiro(&req, false)
}

// A tool result the client marked is_error reached Kiro as a success, so the model read an error
// text as the tool's answer. Every form a result travels in must keep the mark.
func TestToolResultErrorReachesKiro(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)
	payload := failedToolPayload(t, true)
	status := map[string]string{}
	collect := func(msg *KiroUserInputMessage) {
		if msg != nil && msg.UserInputMessageContext != nil {
			for _, result := range msg.UserInputMessageContext.ToolResults {
				status[result.ToolUseID] = result.Status
			}
		}
	}
	for _, entry := range payload.ConversationState.History {
		collect(entry.UserInputMessage)
	}
	collect(&payload.ConversationState.CurrentMessage.UserInputMessage)
	if status["toolu_a"] != "error" || status["toolu_b"] != "error" || status["toolu_c"] != "success" {
		t.Fatalf("toolResult status = %v, want error for a and b, success for c", status)
	}

	outputs := map[string]interface{}{}
	for _, item := range buildKiroResponsesRequest(payload).Input {
		if item["type"] == "function_call_output" {
			outputs[item["call_id"].(string)] = item["output"]
		} else if text, _ := item["content"].(string); strings.Contains(text, "no such file") {
			t.Errorf("CreateResponse repeats a tool result as user text: %q", text)
		}
	}
	if outputs["toolu_a"] != "[Tool error] no such file a" || outputs["toolu_b"] != "[Tool error] no such file b" || outputs["toolu_c"] != "fine" {
		t.Errorf("CreateResponse outputs = %v", outputs)
	}

	for name, p := range map[string]*KiroPayload{
		"narrated history retry": flattenedToolHistory(payload),
		"no tools declared":      failedToolPayload(t, false),
	} {
		raw, err := json.Marshal(p)
		if err != nil {
			t.Fatal(err)
		}
		for _, want := range []string{"[Tool error] no such file a", "[Tool error] no such file b"} {
			if !strings.Contains(string(raw), want) {
				t.Errorf("%s: payload lost %q: %s", name, want, raw)
			}
		}
		if strings.Contains(string(raw), "[Tool error] fine") {
			t.Errorf("%s: a result that worked is marked failed: %s", name, raw)
		}
	}
}

func TestFailedHostedSearchRoundIsAToolError(t *testing.T) {
	req := &ClaudeRequest{Model: "claude-sonnet-4.5"}
	uses := []KiroToolUse{{ToolUseID: "s1", Name: webSearchToolName}, {ToolUseID: "s2", Name: webSearchToolName}}
	appendWebSearchRound(req, &claudeWebSearchRound{}, uses, []webSearchOutcome{{errorCode: "unavailable", errorText: "down"}, {query: "q"}})
	_, _, results := extractClaudeUserContent(req.Messages[1].Content)
	if len(results) != 2 || results[0].Status != "error" || results[1].Status != "success" {
		t.Fatalf("results = %+v, want the failed search marked as an error", results)
	}
}
