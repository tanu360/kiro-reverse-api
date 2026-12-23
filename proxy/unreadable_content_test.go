package proxy

import (
	"encoding/json"
	"strings"
	"testing"
)

// A request whose only content is of a type the proxy cannot read names that block. It used to
// read "at least one non-empty user message is required" (or "input is required"), which sent
// the client looking at the wrong field.
func TestUnreadableContentIsNamedWhenNothingElseIsLeft(t *testing.T) {
	bogus := map[string]interface{}{"type": "bogus"}
	claude := []struct {
		messages []ClaudeMessage
		want     string
	}{
		{[]ClaudeMessage{{Role: "user", Content: []interface{}{bogus}}},
			`messages.0.content.0 has type "bogus", which this proxy cannot read`},
		{[]ClaudeMessage{
			{Role: "user", Content: " "},
			{Role: "assistant", Content: "hello"},
			{Role: "user", Content: []interface{}{map[string]interface{}{"type": "text", "text": " "}, bogus}},
		}, `messages.2.content.1 has type "bogus", which this proxy cannot read`},
		{[]ClaudeMessage{{Role: "user", Content: []interface{}{map[string]interface{}{"text": "hi"}}}},
			"messages.0.content.0 has no type, so this proxy cannot read it"},
		{[]ClaudeMessage{{Role: "user", Content: []interface{}{map[string]interface{}{"type": 3.0}}}},
			"messages.0.content.0.type must be a string, not a number"},
	}
	for _, c := range claude {
		if got := validateClaudeRequestShape(&ClaudeRequest{MaxTokens: 16, Messages: c.messages}); got != c.want {
			t.Errorf("messages %v: got %q, want %q", c.messages, got, c.want)
		}
	}

	chat := []struct {
		messages []OpenAIMessage
		want     string
	}{
		{[]OpenAIMessage{{Role: "user", Content: []interface{}{bogus}}},
			`messages[0].content[0] has type "bogus", which this proxy cannot read`},
		{[]OpenAIMessage{{Role: "system", Content: "be brief"}, {Role: "user", Content: []interface{}{map[string]interface{}{"type": "input_audio", "input_audio": map[string]interface{}{"data": "AAAA", "format": "wav"}}}}},
			`messages[1].content[0] has type "input_audio", which this proxy cannot read`},
	}
	for _, c := range chat {
		if got := validateOpenAIRequestShape(&OpenAIRequest{Messages: c.messages}); got != c.want {
			t.Errorf("chat %v: got %q, want %q", c.messages, got, c.want)
		}
	}

	for _, c := range []struct{ body, want string }{
		{`{"model":"m","input":[{"type":"bogus"}]}`, `input[0] has type "bogus", which this proxy cannot read`},
		{`{"model":"m","input":{"type":"bogus"}}`, `input has type "bogus", which this proxy cannot read`},
		{`{"model":"m","input":[{"role":"system","content":"be brief"},{"type":"reasoning","summary":[]}]}`,
			`input[1] has type "reasoning", which this proxy cannot read`},
		{`{"model":"m","input":[{"role":"user","content":[{"type":"bogus"}]}]}`, `input[0].content[0] has type "bogus", which this proxy cannot read`},
		{`{"model":"m","instructions":"be brief","input":[{"type":"message","role":"user","content":[{"type":"input_text","text":""},{"type":"bogus"}]}]}`,
			`input[0].content[1] has type "bogus", which this proxy cannot read`},
	} {
		var req OpenAIResponsesRequest
		if err := json.Unmarshal([]byte(c.body), &req); err != nil {
			t.Fatal(err)
		}
		if _, got := prepareResponsesRequest(&req, nil); got != c.want {
			t.Errorf("responses %s: got %q, want %q", c.body, got, c.want)
		}
	}
}

// Beside content the proxy reads, a block of an unknown type fails no request: clients send
// newer block types, and the rest of the request is fine.
func TestUnreadableContentNextToTextIsAccepted(t *testing.T) {
	text := map[string]interface{}{"type": "text", "text": "hi"}
	bogus := map[string]interface{}{"type": "bogus"}
	if got := validateClaudeRequestShape(&ClaudeRequest{MaxTokens: 16, Messages: []ClaudeMessage{{Role: "user", Content: []interface{}{bogus, text}}}}); got != "" {
		t.Errorf("messages: %q", got)
	}
	if got := validateOpenAIRequestShape(&OpenAIRequest{Messages: []OpenAIMessage{{Role: "user", Content: []interface{}{text, bogus}}}}); got != "" {
		t.Errorf("chat: %q", got)
	}
	for _, body := range []string{
		`{"model":"m","input":[{"type":"reasoning","summary":[]},{"role":"user","content":"hi"}]}`,
		`{"model":"m","input":[{"role":"user","content":[{"type":"bogus"},{"type":"input_text","text":"hi"}]}]}`,
	} {
		var req OpenAIResponsesRequest
		if err := json.Unmarshal([]byte(body), &req); err != nil {
			t.Fatal(err)
		}
		if _, got := prepareResponsesRequest(&req, nil); got != "" {
			t.Errorf("responses %s: %q", body, got)
		}
	}
	// A request that is empty for another reason keeps its own message.
	if got, want := validateClaudeRequestShape(&ClaudeRequest{MaxTokens: 16, Messages: []ClaudeMessage{{Role: "user", Content: []interface{}{map[string]interface{}{"type": "text", "text": ""}}}}}), "at least one non-empty user message is required"; got != want {
		t.Errorf("empty text block: got %q, want %q", got, want)
	}
}

// sentText is every text Kiro gets for the payload, tool results included.
func sentText(t *testing.T, payload *KiroPayload) string {
	t.Helper()
	raw, err := json.Marshal(payload.ConversationState)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

// A block the proxy cannot read used to vanish: the model answered as if the user had sent
// nothing there. It now reads a note, on every API, in tool results too.
func TestUnreadableContentLeavesANote(t *testing.T) {
	const upload = "[container_upload content omitted: this proxy cannot read it]"
	const document = "[document content omitted: this proxy cannot read it]"
	claude := func(messages string) *KiroPayload {
		var req ClaudeRequest
		if err := json.Unmarshal([]byte(`{"model":"claude-sonnet-4.5","max_tokens":16,"messages":`+messages+`}`), &req); err != nil {
			t.Fatal(err)
		}
		if msg := validateClaudeRequestShape(&req); msg != "" {
			t.Fatalf("%s refused: %s", messages, msg)
		}
		return ClaudeToKiro(&req, false)
	}
	chat := func(messages string) *KiroPayload {
		var req OpenAIRequest
		if err := json.Unmarshal([]byte(`{"model":"claude-sonnet-4.5","messages":`+messages+`}`), &req); err != nil {
			t.Fatal(err)
		}
		if msg := validateOpenAIRequestShape(&req); msg != "" {
			t.Fatalf("%s refused: %s", messages, msg)
		}
		return OpenAIToKiro(&req, false)
	}
	responses := func(input string) *KiroPayload {
		var req OpenAIResponsesRequest
		if err := json.Unmarshal([]byte(`{"model":"claude-sonnet-4.5","input":`+input+`}`), &req); err != nil {
			t.Fatal(err)
		}
		prepared, msg := prepareResponsesRequest(&req, nil)
		if msg != "" {
			t.Fatalf("%s refused: %s", input, msg)
		}
		return OpenAIToKiro(&prepared.OpenAIRequest, false)
	}
	for _, tc := range []struct {
		name    string
		payload *KiroPayload
		want    []string
	}{
		{"messages", claude(`[{"role":"user","content":[{"type":"text","text":"read it"},{"type":"container_upload","file_id":"file_1"}]}]`), []string{"read it", upload}},
		{"messages, in history", claude(`[{"role":"user","content":[{"type":"text","text":"read it"},{"type":"container_upload","file_id":"file_1"}]},{"role":"assistant","content":"ok"},{"role":"user","content":"go on"}]`), []string{"read it", upload, "go on"}},
		{"messages, file document", claude(`[{"role":"user","content":[{"type":"text","text":"read it"},{"type":"document","source":{"type":"file","file_id":"file_1"}}]}]`), []string{document}},
		{"messages, search result", claude(`[{"role":"user","content":[{"type":"text","text":"which?"},{"type":"search_result","source":"https://a.example","title":"Docs","content":[{"type":"text","text":"Use port 8080."}]}]}]`), []string{"[Search result: Docs (https://a.example)]", "Use port 8080."}},
		{"messages, tool result", claude(`[{"role":"user","content":"run"},{"role":"assistant","content":[{"type":"tool_use","id":"toolu_1","name":"run","input":{}}]},{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_1","content":[{"type":"text","text":"done"},{"type":"container_upload","file_id":"file_1"}]}]}]`), []string{"done", upload}},
		{"chat", chat(`[{"role":"user","content":[{"type":"text","text":"hear it"},{"type":"input_audio","input_audio":{"data":"AAAA","format":"wav"}}]}]`), []string{"hear it", "[input_audio content omitted: this proxy cannot read it]"}},
		{"chat, tool message", chat(`[{"role":"user","content":"run"},{"role":"assistant","tool_calls":[{"id":"call_1","type":"function","function":{"name":"run","arguments":"{}"}}]},{"role":"tool","tool_call_id":"call_1","content":[{"type":"text","text":"done"},{"type":"video","url":"x"}]}]`), []string{"done", "[video content omitted: this proxy cannot read it]"}},
		{"responses, content part", responses(`[{"role":"user","content":[{"type":"input_text","text":"read it"},{"type":"input_file","file_id":"file_1"}]}]`), []string{"read it", "[input_file content omitted: this proxy cannot read it]"}},
		{"responses, item", responses(`[{"role":"user","content":"look"},{"type":"computer_call_output","call_id":"c1","output":{"type":"computer_screenshot","file_id":"file_1"}}]`), []string{"look", "[computer_call_output content omitted: this proxy cannot read it]"}},
	} {
		sent := sentText(t, tc.payload)
		for _, want := range tc.want {
			if !strings.Contains(sent, want) {
				t.Errorf("%s: Kiro got no %q: %s", tc.name, want, sent)
			}
		}
	}
}

// What clients replay from earlier turns stays silent: a note about it on every later turn
// would only distract the model.
func TestReplayedHistoryLeavesNoNote(t *testing.T) {
	var claude ClaudeRequest
	if err := json.Unmarshal([]byte(`{"model":"claude-sonnet-4.5","max_tokens":16,"messages":[
		{"role":"user","content":"hi"},
		{"role":"assistant","content":[{"type":"thinking","thinking":"hm","signature":"s"},{"type":"redacted_thinking","data":"x"},{"type":"server_tool_use","id":"srvtoolu_1","name":"web_search","input":{"query":"q"}},{"type":"web_search_tool_result","tool_use_id":"srvtoolu_1","content":[]},{"type":"code_execution_tool_result","tool_use_id":"srvtoolu_2","content":{}},{"type":"text","text":"found"},{"type":"tool_use","id":"toolu_1","name":"ToolSearch","input":{}}]},
		{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_1","content":[{"type":"tool_reference","tool_name":"Read"}]},{"type":"cache_edits","edits":[]},{"type":"text","text":"go on"}]}]}`), &claude); err != nil {
		t.Fatal(err)
	}
	before, _ := json.Marshal(claude.Messages)
	if sent := sentText(t, ClaudeToKiro(&claude, false)); strings.Contains(sent, "omitted") {
		t.Errorf("messages: %s", sent)
	}
	if after, _ := json.Marshal(claude.Messages); string(after) != string(before) {
		t.Errorf("the translation changed the caller's messages: %s", after)
	}

	var responses OpenAIResponsesRequest
	if err := json.Unmarshal([]byte(`{"model":"claude-sonnet-4.5","input":[{"role":"user","content":"hi"},
		{"type":"reasoning","summary":[]},{"type":"web_search_call","id":"ws_1","status":"completed"},{"type":"image_generation_call","id":"ig_1"},{"type":"item_reference","id":"msg_1"},{"type":"compaction","encrypted_content":"x"},
		{"role":"assistant","content":[{"type":"output_text","text":"found"}]},{"role":"user","content":"go on"}]}`), &responses); err != nil {
		t.Fatal(err)
	}
	prepared, msg := prepareResponsesRequest(&responses, nil)
	if msg != "" {
		t.Fatalf("responses refused: %s", msg)
	}
	if sent := sentText(t, OpenAIToKiro(&prepared.OpenAIRequest, false)); strings.Contains(sent, "omitted") {
		t.Errorf("responses: %s", sent)
	}
}
