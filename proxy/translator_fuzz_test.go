package proxy

import (
	"encoding/json"
	"testing"
)

// checkKiroPayloadInvariants asserts what upstream needs of every translated request: turns
// that start with the user, tool IDs Kiro accepts, every structured toolUse answered by the
// next turn's toolResults (the code's own toolHistoryPaired check), earlier structured calls
// naming a declared tool, and current tool results that answer the last assistant turn.
func checkKiroPayloadInvariants(t *testing.T, payload *KiroPayload, bodyLen int) {
	t.Helper()
	if payload == nil {
		t.Fatal("nil payload")
	}
	if _, err := json.Marshal(payload); err != nil {
		t.Fatalf("payload does not marshal: %v", err)
	}
	current := payload.ConversationState.CurrentMessage.UserInputMessage
	if current.Content == "" && len(current.Images) == 0 {
		t.Fatal("current message is empty")
	}
	declared := map[string]bool{}
	var currentResults []KiroToolResult
	if ctx := current.UserInputMessageContext; ctx != nil {
		for _, tool := range ctx.Tools {
			declared[tool.ToolSpecification.Name] = true
		}
		currentResults = ctx.ToolResults
	}

	history := payload.ConversationState.History
	currentIDs := collectToolResultIDs(currentResults)
	//! The turn the current tool results answer stays structured whatever tool it names (as it
	//! did before structured history); only earlier pairs must name a declared tool.
	activeIdx := -1
	if currentToolResultsMatchLastAssistant(history, currentIDs) {
		activeIdx = len(history) - 1
	}
	for i, entry := range history {
		user, assistant := entry.UserInputMessage, entry.AssistantResponseMessage
		if (user == nil) == (assistant == nil) {
			t.Fatalf("history[%d] has user=%v assistant=%v", i, user != nil, assistant != nil)
		}
		if i == 0 && assistant != nil {
			t.Fatal("history starts with an assistant turn")
		}
		if assistant != nil {
			for _, tu := range assistant.ToolUses {
				if !kiroAcceptsToolUseID(tu.ToolUseID) || tu.ToolUseID == "" {
					t.Fatalf("history[%d] toolUse ID %q is one Kiro rejects", i, tu.ToolUseID)
				}
				if i != activeIdx && !declared[tu.Name] {
					t.Fatalf("history[%d] toolUse %q names no declared tool (%v)", i, tu.Name, declared)
				}
			}
		}
		if user != nil && user.UserInputMessageContext != nil {
			for _, tr := range user.UserInputMessageContext.ToolResults {
				if !kiroAcceptsToolUseID(tr.ToolUseID) || tr.ToolUseID == "" {
					t.Fatalf("history[%d] toolResult ID %q is one Kiro rejects", i, tr.ToolUseID)
				}
			}
		}
	}
	if !toolHistoryPaired(history, currentIDs, structuredToolPairs(history, nil)) {
		t.Fatalf("history has an unpaired structured tool turn: %s", mustJSON(t, history))
	}
	if len(currentResults) > 0 {
		for _, tr := range currentResults {
			if !kiroAcceptsToolUseID(tr.ToolUseID) || tr.ToolUseID == "" {
				t.Fatalf("current toolResult ID %q is one Kiro rejects", tr.ToolUseID)
			}
		}
	}
	//! Upstream rejects structured toolUse / toolResult blocks without a tool list (TOOL_CONFIG_MISSING).
	if len(declared) == 0 {
		if len(currentResults) > 0 {
			t.Fatalf("current toolResults sent with no tool list: %s", mustJSON(t, payload.ConversationState))
		}
		for i, entry := range history {
			if a := entry.AssistantResponseMessage; a != nil && len(a.ToolUses) > 0 {
				t.Fatalf("history[%d] toolUses sent with no tool list", i)
			}
			if u := entry.UserInputMessage; u != nil && u.UserInputMessageContext != nil && len(u.UserInputMessageContext.ToolResults) > 0 {
				t.Fatalf("history[%d] toolResults sent with no tool list", i)
			}
		}
	}
	assertCurrentToolResultsAnswerLastTurn(t, payload)
	//! JSON escaping can grow text sixfold; below this the request must fit without the
	//! recent-turn floor that truncation keeps however large it is.
	if bodyLen <= 64<<10 {
		if size := payloadByteSize(payload); size > maxPayloadBytes {
			t.Fatalf("payload is %d bytes, over the %d limit", size, maxPayloadBytes)
		}
	}
}

var claudeTranslationSeeds = []string{
	`{"model":"claude-sonnet-4-5","messages":[{"role":"user","content":"go"},{"role":"assistant","content":[{"type":"tool_use","id":"t1","name":"a","input":{}}]},{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"ok"}]}]}`,
	`{"model":"claude-sonnet-4-5","max_tokens":100,"messages":[{"role":"user","content":"hi"}]}`,
	`{"model":"claude-sonnet-4-5","system":"be brief","messages":[{"role":"assistant","content":"lead"},{"role":"user","content":"hi"}]}`,
	`{"model":"claude-opus-4-1","tools":[{"name":"get_weather","input_schema":{"type":"object"}}],"messages":[
		{"role":"user","content":"weather?"},
		{"role":"assistant","content":[{"type":"text","text":"checking"},{"type":"tool_use","id":"functions.get_weather:0","name":"get_weather","input":{"city":"Paris"}}]},
		{"role":"user","content":[{"type":"tool_result","tool_use_id":"functions.get_weather:0","content":"sunny"}]}]}`,
	`{"model":"claude-opus-4-1","tools":[{"name":"a"},{"name":"b"}],"messages":[
		{"role":"user","content":"go"},
		{"role":"assistant","content":[{"type":"tool_use","id":"t1","name":"a","input":{}},{"type":"tool_use","id":"t2","name":"b","input":{}}]},
		{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"one"}]},
		{"role":"assistant","content":[{"type":"tool_use","id":"t3","name":"gone","input":{}}]},
		{"role":"user","content":[{"type":"tool_result","tool_use_id":"t3","content":[{"type":"text","text":"x"}]},{"type":"text","text":"and?"}]}]}`,
	`{"model":"claude-sonnet-4-5","tool_choice":{"type":"none"},"tools":[{"name":"a"}],"messages":[
		{"role":"user","content":"go"},
		{"role":"assistant","content":[{"type":"tool_use","id":"t1","name":"a","input":{}}]},
		{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"r"}]}]}`,
	`{"model":"claude-sonnet-4-5","thinking":{"type":"enabled","budget_tokens":1024},"max_tokens":4096,"messages":[
		{"role":"user","content":"q"},
		{"role":"assistant","content":[{"type":"thinking","thinking":"hmm","signature":"sig"},{"type":"text","text":"a"}]},
		{"role":"system","content":"mid-conversation note"},
		{"role":"user","content":[{"type":"text","text":""}]}]}`,
	`{"model":"claude-sonnet-4-5","messages":[{"role":"user","content":[{"type":"image","source":{"type":"base64","media_type":"image/png","data":"iVBORw0KGgo="}}]}]}`,
	`{"model":"claude-sonnet-4-5","messages":[
		{"role":"user","content":"a"},{"role":"assistant","content":""},{"role":"user","content":"a"},
		{"role":"assistant","content":"."},{"role":"user","content":[{"type":"tool_result","tool_use_id":"","content":"orphan"}]}]}`,
}

func FuzzClaudeToKiro(f *testing.F) {
	f.Add([]byte(`{"model":"claude-sonnet-4-5","messages":[{"role":"user","content":"go"},{"role":"assistant","content":[{"type":"tool_use","id":"t1","name":"a","input":{}}]},{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"r"}]}]}`), false)
	for _, seed := range claudeTranslationSeeds {
		f.Add([]byte(seed), false)
		f.Add([]byte(seed), true)
	}
	f.Fuzz(func(t *testing.T, body []byte, thinking bool) {
		var req ClaudeRequest
		if json.Unmarshal(body, &req) != nil || len(req.Messages) > 64 {
			return
		}
		if validateClaudeRequestShape(&req) != "" {
			return
		}
		if mode, _ := claudeWebSearchModeFor(&req); mode != claudeWebSearchNone {
			return
		}
		checkKiroPayloadInvariants(t, ClaudeToKiro(&req, thinking), len(body))
	})
}

var openAITranslationSeeds = []string{
	`{"model":"gpt-4o","messages":[{"role":"user","content":"hi"}]}`,
	`{"model":"gpt-4o","messages":[{"role":"system","content":"sys"},{"role":"developer","content":"dev"},{"role":"user","content":[{"type":"text","text":"hi"}]}]}`,
	`{"model":"claude-sonnet-4-5","tools":[{"type":"function","function":{"name":"read","parameters":{"type":"object"}}}],"messages":[
		{"role":"user","content":"read it"},
		{"role":"assistant","content":null,"tool_calls":[{"id":"functions.read:0","type":"function","function":{"name":"read","arguments":"{\"p\":1}"}}]},
		{"role":"tool","tool_call_id":"functions.read:0","content":"data"}]}`,
	`{"model":"claude-sonnet-4-5","tools":[{"type":"function","function":{"name":"read"}},{"type":"function","function":{"name":"write"}}],"messages":[
		{"role":"user","content":"go"},
		{"role":"assistant","tool_calls":[{"id":"c1","function":{"name":"read","arguments":"{}"}},{"id":"c2","function":{"name":"write","arguments":"not json"}}]},
		{"role":"tool","tool_call_id":"c1","content":"r1"},
		{"role":"user","content":"and the other?"}]}`,
	`{"model":"gpt-4o","tool_choice":"none","tools":[{"type":"function","function":{"name":"read"}}],"messages":[
		{"role":"user","content":"go"},
		{"role":"assistant","tool_calls":[{"id":"c1","function":{"name":"read","arguments":"{}"}}]},
		{"role":"tool","tool_call_id":"c1","content":"r1"}]}`,
	`{"model":"gpt-4o","messages":[{"role":"assistant","content":"first"},{"role":"tool","tool_call_id":"zz","content":"stray"},{"role":"user","content":"q"}]}`,
	`{"model":"gpt-4o","tools":[{"type":"web_search"},{"type":"function","function":{"name":"web_search"}}],"messages":[{"role":"user","content":"news"}]}`,
	`{"model":"gpt-4o","functions":[{"name":"get_weather","parameters":{"type":"object"}}],"function_call":"auto","messages":[
		{"role":"user","content":"weather?"},
		{"role":"assistant","content":null,"function_call":{"name":"get_weather","arguments":"{\"city\":\"Delhi\"}"}},
		{"role":"function","name":"get_weather","content":"31C"},
		{"role":"assistant","content":"31C. Again?"},
		{"role":"user","content":"yes"},
		{"role":"assistant","function_call":{"name":"get_weather","arguments":"{}"}},
		{"role":"function","name":"other","content":"stray"},
		{"role":"function","name":"get_weather","content":"30C"}]}`,
	`{"model":"gpt-4o","function_call":{"name":"get_weather"},"functions":[{"name":"get_weather"}],"messages":[{"role":"function","name":"get_weather","content":"orphan"},{"role":"user","content":"q"}]}`,
}

func FuzzOpenAIToKiro(f *testing.F) {
	f.Add([]byte(`{"model":"gpt-4o","messages":[{"role":"user","content":"go"},{"role":"assistant","tool_calls":[{"id":"c1","function":{"name":"read","arguments":"{}"}}]},{"role":"tool","tool_call_id":"c1","content":"r"}]}`), false)
	for _, seed := range openAITranslationSeeds {
		f.Add([]byte(seed), false)
		f.Add([]byte(seed), true)
	}
	f.Fuzz(func(t *testing.T, body []byte, thinking bool) {
		var req OpenAIRequest
		if json.Unmarshal(body, &req) != nil || len(req.Messages) > 64 {
			return
		}
		if applyLegacyFunctionCalling(&req) != "" || validateOpenAIRequestShape(&req) != "" {
			return
		}
		checkKiroPayloadInvariants(t, OpenAIToKiro(&req, thinking), len(body))
	})
}
