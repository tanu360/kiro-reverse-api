package proxy

import (
	"encoding/json"
	"kiro-proxy/config"
	"reflect"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestExtractOpenAIMessageTextStructured(t *testing.T) {
	content := []interface{}{
		map[string]interface{}{"type": "text", "text": "alpha"},
		map[string]interface{}{"type": "input_text", "text": "beta"},
	}

	if got := extractOpenAIMessageText(content); got != "alphabeta" {
		t.Fatalf("expected concatenated structured text, got %q", got)
	}

	nested := map[string]interface{}{
		"content": []interface{}{map[string]interface{}{"type": "text", "text": "nested"}},
	}
	if got := extractOpenAIMessageText(nested); got != "nested" {
		t.Fatalf("expected nested content extraction, got %q", got)
	}
}

// Live on 8080 a developer message never reached upstream: no effect on the
// reply and 142 fewer prompt tokens than the same text sent as system.
func TestOpenAIToKiroKeepsDeveloperMessages(t *testing.T) {
	payload := OpenAIToKiro(&OpenAIRequest{
		Model: "claude-sonnet-4.5",
		Messages: []OpenAIMessage{
			{Role: "developer", Content: "DEVELOPER-RULE-7"},
			{Role: "user", Content: "hello"},
		},
	}, false)

	raw, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), "DEVELOPER-RULE-7") {
		t.Fatalf("developer message dropped from payload: %s", raw)
	}
	if got := payload.ConversationState.CurrentMessage.UserInputMessage.Content; strings.Contains(got, "DEVELOPER-RULE-7") {
		t.Fatalf("developer message leaked into user turn: %q", got)
	}
}

// Live: with a partially answered parallel batch the narrated text is the only
// carrier of tool output, and the model saw lines 0000-0159 of 300 (the 4000-byte cap).
func TestPartialToolBatchKeepsFullToolOutput(t *testing.T) {
	output := strings.Repeat("line of build output\n", 400) + "FINAL_MARKER=ZEBRA"
	payload := OpenAIToKiro(&OpenAIRequest{
		Model: "claude-sonnet-4.5",
		Messages: []OpenAIMessage{
			{Role: "user", Content: "run both"},
			{Role: "assistant", ToolCalls: []ToolCall{testToolCall("call_1", "run_a", `{}`), testToolCall("call_2", "run_b", `{}`)}},
			{Role: "tool", ToolCallID: "call_1", Content: output},
		},
	}, false)

	current := payload.ConversationState.CurrentMessage.UserInputMessage
	if ctx := current.UserInputMessageContext; ctx != nil && len(ctx.ToolResults) > 0 {
		t.Fatalf("partial batch should travel as text, got structured results")
	}
	if !strings.Contains(current.Content, "FINAL_MARKER=ZEBRA") {
		t.Fatalf("tool output cut: %d bytes, tail %q", len(current.Content), current.Content[len(current.Content)-40:])
	}
}

func TestToolResultsSummaryCapKeepsValidUTF8(t *testing.T) {
	got := buildToolResultsContinuation([]KiroToolResult{{Content: []KiroResultContent{{Text: strings.Repeat("é", 3000)}}}})
	if len(got) > 4000 || !utf8.ValidString(got) {
		t.Fatalf("summary len=%d valid=%v", len(got), utf8.ValidString(got))
	}
}

func TestOpenAIToKiroPreservesStructuredAssistantAndToolContent(t *testing.T) {
	req := &OpenAIRequest{
		Model: "claude-sonnet-4.5",
		Messages: []OpenAIMessage{
			{
				Role: "system",
				Content: []interface{}{
					map[string]interface{}{"type": "text", "text": "system-a"},
					map[string]interface{}{"type": "text", "text": "system-b"},
				},
			},
			{Role: "user", Content: "first-question"},
			{
				Role: "assistant",
				Content: []interface{}{
					map[string]interface{}{"type": "text", "text": "assistant-structured"},
				},
			},
			{
				Role:       "tool",
				ToolCallID: "call_1",
				Content: []interface{}{
					map[string]interface{}{"type": "text", "text": "tool-result-structured"},
				},
			},
		},
	}

	payload := OpenAIToKiro(req, false)

	if len(payload.ConversationState.History) != 4 {
		t.Fatalf("expected 4 history items (2 priming + 2 conversation), got %d", len(payload.ConversationState.History))
	}

	primingUser := payload.ConversationState.History[0].UserInputMessage
	if primingUser == nil {
		t.Fatalf("expected history[0] to be priming user message")
	}
	if !strings.Contains(primingUser.Content, "system-a") || !strings.Contains(primingUser.Content, "system-b") {
		t.Fatalf("expected priming user message to contain system prompt, got %q", primingUser.Content)
	}
	if strings.Contains(primingUser.Content, "first-question") {
		t.Fatalf("expected system prompt priming not to contain user question, got %q", primingUser.Content)
	}

	primingAssistant := payload.ConversationState.History[1].AssistantResponseMessage
	if primingAssistant == nil {
		t.Fatalf("expected history[1] to be priming assistant message")
	}
	if primingAssistant.Content != "I will follow these instructions." {
		t.Fatalf("expected priming assistant ack, got %q", primingAssistant.Content)
	}

	firstConvUser := payload.ConversationState.History[2].UserInputMessage
	if firstConvUser == nil {
		t.Fatalf("expected history[2] to be first conversation user message")
	}
	if !strings.Contains(firstConvUser.Content, "first-question") {
		t.Fatalf("expected history[2] to contain first-question, got %q", firstConvUser.Content)
	}

	historyAssistant := payload.ConversationState.History[3].AssistantResponseMessage
	if historyAssistant == nil {
		t.Fatalf("expected history[3] to be assistant message")
	}
	if historyAssistant.Content != "assistant-structured" {
		t.Fatalf("expected assistant structured content to be preserved, got %q", historyAssistant.Content)
	}

	cur := payload.ConversationState.CurrentMessage.UserInputMessage
	if !strings.Contains(cur.Content, "tool-result-structured") {
		t.Fatalf("expected tool-result continuation content, got %q", cur.Content)
	}
	if cur.UserInputMessageContext != nil && len(cur.UserInputMessageContext.ToolResults) != 0 {
		t.Fatalf("expected orphan tool result to be flattened into text, not kept structured")
	}
}

func TestOpenAIToKiroAssistantMapContentInHistory(t *testing.T) {
	req := &OpenAIRequest{
		Model: "claude-sonnet-4.5",
		Messages: []OpenAIMessage{
			{Role: "user", Content: "u1"},
			{Role: "assistant", Content: map[string]interface{}{"type": "text", "text": "assistant-map"}},
			{Role: "user", Content: "u2"},
		},
	}

	payload := OpenAIToKiro(req, false)

	if len(payload.ConversationState.History) != 2 {
		t.Fatalf("expected 2 history entries, got %d", len(payload.ConversationState.History))
	}
	assistant := payload.ConversationState.History[1].AssistantResponseMessage
	if assistant == nil {
		t.Fatalf("expected second history entry to be assistant")
	}
	if assistant.Content != "assistant-map" {
		t.Fatalf("expected assistant map content preserved, got %q", assistant.Content)
	}
}

func TestOpenAIToKiroAssistantToolCallsDoNotInjectPlaceholder(t *testing.T) {
	req := &OpenAIRequest{
		Model: "claude-sonnet-4.5",
		Messages: []OpenAIMessage{
			{Role: "user", Content: "find weather"},
			{
				Role:    "assistant",
				Content: nil,
				ToolCalls: []ToolCall{{
					ID:   "call_1",
					Type: "function",
					Function: struct {
						Name      string `json:"name"`
						Arguments string `json:"arguments"`
					}{Name: "get_weather", Arguments: "{}"},
				}},
			},
			{Role: "user", Content: "continue"},
		},
		Tools: []OpenAITool{testOpenAIFunctionTool("get_weather")},
	}

	//! A call the client never answered stays unpaired, so even structured mode must drop it.
	for _, structured := range []bool{false, true} {
		setStructuredToolHistoryForTest(t, structured)
		payload := OpenAIToKiro(req, false)
		for i, h := range payload.ConversationState.History {
			a := h.AssistantResponseMessage
			if a == nil {
				continue
			}
			if len(a.ToolUses) != 0 {
				t.Fatalf("structured=%v: history[%d] retains unanswered toolUses", structured, i)
			}
			if strings.Contains(a.Content, "get_weather") || strings.Contains(a.Content, "[Called tool") {
				t.Fatalf("structured=%v: history[%d] assistant contains tool-invocation text: %q", structured, i, a.Content)
			}
			if c := strings.TrimSpace(a.Content); c == "." || c == "" || c == minimalFallbackUserContent {
				t.Fatalf("structured=%v: history[%d] is a hollow assistant turn that should have been dropped", structured, i)
			}
		}
	}
}

func TestOpenAIConversationIDStableFromAnchor(t *testing.T) {
	baseMessages := []OpenAIMessage{
		{Role: "system", Content: "You are helpful"},
		{Role: "user", Content: "Build calculator"},
		{Role: "assistant", Content: "Sure"},
		{Role: "user", Content: "Continue"},
	}

	reqA := &OpenAIRequest{Model: "claude-sonnet-4.5", Messages: baseMessages}
	reqB := &OpenAIRequest{Model: "claude-sonnet-4.5", Messages: append(baseMessages, OpenAIMessage{Role: "assistant", Content: "Next step"})}

	payloadA := OpenAIToKiro(reqA, false)
	payloadB := OpenAIToKiro(reqB, false)

	if payloadA.ConversationState.ConversationID == "" || payloadB.ConversationState.ConversationID == "" {
		t.Fatalf("expected non-empty conversation IDs")
	}
	if payloadA.ConversationState.ConversationID != payloadB.ConversationState.ConversationID {
		t.Fatalf("expected stable conversation ID across turns, got %q vs %q", payloadA.ConversationState.ConversationID, payloadB.ConversationState.ConversationID)
	}
}

func TestClaudeConversationIDStableFromAnchor(t *testing.T) {
	reqA := &ClaudeRequest{
		Model:  "claude-sonnet-4.5",
		System: "sys",
		Messages: []ClaudeMessage{
			{Role: "user", Content: "hello"},
		},
	}
	reqB := &ClaudeRequest{
		Model:  "claude-sonnet-4.5",
		System: "sys",
		Messages: []ClaudeMessage{
			{Role: "user", Content: "hello"},
			{Role: "assistant", Content: "ok"},
			{Role: "user", Content: "next"},
		},
	}

	payloadA := ClaudeToKiro(reqA, false)
	payloadB := ClaudeToKiro(reqB, false)

	if payloadA.ConversationState.ConversationID == "" || payloadB.ConversationState.ConversationID == "" {
		t.Fatalf("expected non-empty conversation IDs")
	}
	if payloadA.ConversationState.ConversationID != payloadB.ConversationState.ConversationID {
		t.Fatalf("expected stable conversation ID across turns, got %q vs %q", payloadA.ConversationState.ConversationID, payloadB.ConversationState.ConversationID)
	}
}

func TestOpenAIConversationIDRandomForSyntheticAnchor(t *testing.T) {
	req := &OpenAIRequest{
		Model: "claude-sonnet-4.5",
		Messages: []OpenAIMessage{
			{Role: "assistant", Content: "prefill"},
		},
	}

	payloadA := OpenAIToKiro(req, false)
	payloadB := OpenAIToKiro(req, false)

	if payloadA.ConversationState.ConversationID == payloadB.ConversationState.ConversationID {
		t.Fatalf("expected synthetic anchor to generate non-deterministic conversation IDs")
	}
}

func TestClaudeToKiroDropsLeadingAssistantHistory(t *testing.T) {
	req := &ClaudeRequest{
		Model: "claude-sonnet-4.5",
		Messages: []ClaudeMessage{
			{Role: "assistant", Content: "prefill"},
			{Role: "user", Content: "real user message"},
		},
	}

	payload := ClaudeToKiro(req, false)

	if len(payload.ConversationState.History) != 0 {
		t.Fatalf("expected leading assistant-only history to be dropped, got %d entries", len(payload.ConversationState.History))
	}

	if strings.Contains(payload.ConversationState.CurrentMessage.UserInputMessage.Content, "Begin conversation") {
		t.Fatalf("unexpected synthetic Begin conversation injection in current content: %q", payload.ConversationState.CurrentMessage.UserInputMessage.Content)
	}
}

func TestKiroToClaudeResponseCanEmitEmptyThinkingBlock(t *testing.T) {
	resp := KiroToClaudeResponse("final answer", "", true, nil, 10, 20, "claude-sonnet-4.6")

	if len(resp.Content) != 2 {
		t.Fatalf("expected empty thinking block plus text block, got %d blocks", len(resp.Content))
	}
	if resp.Content[0].Type != "thinking" {
		t.Fatalf("expected first block to be thinking, got %#v", resp.Content[0])
	}
	if resp.Content[0].Thinking != "" {
		t.Fatalf("expected omitted thinking block to have empty content, got %#v", resp.Content[0].Thinking)
	}
	if resp.Content[1].Type != "text" || resp.Content[1].Text != "final answer" {
		t.Fatalf("expected text block to be preserved, got %#v", resp.Content[1])
	}
}

func TestToolResultsContinuationIncludesInstructionPrefix(t *testing.T) {
	req := &OpenAIRequest{
		Model: "claude-sonnet-4.5",
		Messages: []OpenAIMessage{
			{Role: "user", Content: "find data"},
			{Role: "assistant", ToolCalls: []ToolCall{{
				ID:   "call_1",
				Type: "function",
				Function: struct {
					Name      string `json:"name"`
					Arguments string `json:"arguments"`
				}{Name: "fetch", Arguments: "{}"},
			}}},
			{Role: "tool", ToolCallID: "call_1", Content: "result-1"},
		},
	}

	payload := OpenAIToKiro(req, false)
	content := payload.ConversationState.CurrentMessage.UserInputMessage.Content

	if !strings.Contains(content, toolResultsContinuationPrefix) {
		t.Fatalf("expected tool continuation prefix, got %q", content)
	}
	if !strings.Contains(content, "result-1") {
		t.Fatalf("expected tool result text in continuation content, got %q", content)
	}
}

func TestEnsureObjectSchemaRemovesKiroRejectedFieldsRecursively(t *testing.T) {
	input := map[string]interface{}{
		"type":                 "object",
		"required":             []interface{}{},
		"additionalProperties": false,
		"properties": map[string]interface{}{
			"path": map[string]interface{}{
				"type":                 "string",
				"required":             nil,
				"additionalProperties": map[string]interface{}{"type": "string"},
			},
			"options": map[string]interface{}{
				"type":                 "object",
				"additionalProperties": false,
				"properties": map[string]interface{}{
					"force": map[string]interface{}{"type": "boolean"},
				},
			},
		},
		"anyOf": []interface{}{
			map[string]interface{}{
				"type":                 "object",
				"required":             []interface{}{},
				"additionalProperties": false,
			},
		},
	}

	got := ensureObjectSchema(input).(map[string]interface{})
	if schemaContainsKey(got, "additionalProperties") {
		t.Fatalf("expected additionalProperties to be removed recursively, got %#v", got)
	}
	if schemaContainsKey(got, "required") {
		t.Fatalf("expected empty/nil required fields to be removed recursively, got %#v", got)
	}
	if _, stillPresent := input["additionalProperties"]; !stillPresent {
		t.Fatalf("expected sanitizer not to mutate caller schema")
	}
}

func TestEnsureObjectSchemaFlattensTopLevelComposition(t *testing.T) {
	input := map[string]interface{}{
		"oneOf": []interface{}{
			map[string]interface{}{
				"type": "object",
				"properties": map[string]interface{}{
					"command": map[string]interface{}{"type": "string"},
				},
			},
			map[string]interface{}{
				"type": "object",
				"properties": map[string]interface{}{
					"patch": map[string]interface{}{"type": "string"},
				},
			},
		},
	}

	got := ensureObjectSchema(input).(map[string]interface{})
	for _, kw := range []string{"oneOf", "anyOf", "allOf"} {
		if _, present := got[kw]; present {
			t.Fatalf("expected %s removed from top level, got %#v", kw, got)
		}
	}
	if got["type"] != "object" {
		t.Fatalf("expected type object, got %#v", got["type"])
	}
	props, ok := got["properties"].(map[string]interface{})
	if !ok {
		t.Fatalf("expected merged properties, got %#v", got)
	}
	if _, ok := props["command"]; !ok {
		t.Fatalf("expected command property lifted, got %#v", props)
	}
	if _, ok := props["patch"]; !ok {
		t.Fatalf("expected patch property lifted, got %#v", props)
	}
}

func TestConvertOpenAIToolsSanitizesSchemaAndDescription(t *testing.T) {
	var tool OpenAITool
	tool.Type = "function"
	tool.Function.Name = "read_file"
	tool.Function.Parameters = map[string]interface{}{
		"type":                 "object",
		"required":             []string{},
		"additionalProperties": false,
	}

	tools, _ := convertOpenAITools([]OpenAITool{tool})
	if len(tools) != 1 {
		t.Fatalf("expected one converted tool, got %d", len(tools))
	}
	if strings.TrimSpace(tools[0].ToolSpecification.Description) == "" {
		t.Fatalf("expected fallback tool description")
	}
	schema := tools[0].ToolSpecification.InputSchema.JSON.(map[string]interface{})
	if schemaContainsKey(schema, "additionalProperties") {
		t.Fatalf("expected OpenAI tool schema to be sanitized, got %#v", schema)
	}
	if schemaContainsKey(schema, "required") {
		t.Fatalf("expected empty required field to be removed, got %#v", schema)
	}
}

func TestConvertOpenAIToolsSanitizesDuplicateNamesAndMapsBack(t *testing.T) {
	var first OpenAITool
	first.Type = "function"
	first.Function.Name = "mcp__computer_use__click"
	first.Function.Parameters = map[string]interface{}{"type": "object"}

	var second OpenAITool
	second.Type = "function"
	second.Function.Name = "mcp__lightpanda__click"
	second.Function.Parameters = map[string]interface{}{"type": "object"}

	tools, nameMap := convertOpenAITools([]OpenAITool{first, second})
	if len(tools) != 2 {
		t.Fatalf("expected two converted tools, got %d", len(tools))
	}
	firstName := tools[0].ToolSpecification.Name
	secondName := tools[1].ToolSpecification.Name
	if firstName == first.Function.Name || secondName == second.Function.Name {
		t.Fatalf("expected namespaced tool names to be sanitized, got %q and %q", firstName, secondName)
	}
	if firstName == secondName {
		t.Fatalf("expected sanitized tool names to be unique, got %q", firstName)
	}
	if nameMap[firstName] != first.Function.Name || nameMap[secondName] != second.Function.Name {
		t.Fatalf("expected sanitized names to map back, got %#v", nameMap)
	}
}

func schemaContainsKey(value interface{}, key string) bool {
	switch v := value.(type) {
	case map[string]interface{}:
		if _, ok := v[key]; ok {
			return true
		}
		for _, child := range v {
			if schemaContainsKey(child, key) {
				return true
			}
		}
	case []interface{}:
		for _, child := range v {
			if schemaContainsKey(child, key) {
				return true
			}
		}
	}
	return false
}

func TestParseModelAndThinkingNormalizesClaudeDashVersions(t *testing.T) {
	initDefaultMappingsConfig(t)
	if err := config.UpdateModelMappings([]config.ModelMappingRule{}); err != nil {
		t.Fatalf("UpdateModelMappings: %v", err)
	}
	tests := []struct {
		name         string
		input        string
		wantModel    string
		wantThinking bool
	}{
		{"future opus dash form", "claude-opus-4-8", "claude-opus-4.8", false},
		{"future opus dot form", "claude-opus-4.8", "claude-opus-4.8", false},
		{"future sonnet major", "claude-sonnet-5-0", "claude-sonnet-5.0", false},
		{"thinking suffix", "claude-opus-4-8-thinking", "claude-opus-4.8", true},
		{"dated sonnet snapshot", "claude-sonnet-4-5-20250929", "claude-sonnet-4.5", false},
		{"dated haiku snapshot", "claude-haiku-4-5-20251001", "claude-haiku-4.5", false},
		{"dated snapshot with thinking suffix", "claude-opus-4-5-20251101-thinking", "claude-opus-4.5", true},
		{"dot form with a date", "claude-haiku-4.5-20251001", "claude-haiku-4.5", false},
		{"kiro listed gpt 4o stays direct", "gpt-4o", "gpt-4o", false},
		{"kiro listed gpt 4 stays direct", "gpt-4", "gpt-4", false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gotModel, gotThinking := ParseModelAndThinking(tt.input, "-thinking")
			if gotModel != tt.wantModel || gotThinking != tt.wantThinking {
				t.Fatalf("ParseModelAndThinking(%q) = (%q, %v), want (%q, %v)", tt.input, gotModel, gotThinking, tt.wantModel, tt.wantThinking)
			}
		})
	}
}

func TestParseModelAndThinkingUsesConfiguredMappings(t *testing.T) {
	if err := config.Init(tempDBPath(t)); err != nil {
		t.Fatalf("config.Init: %v", err)
	}
	t.Cleanup(func() {
		_ = config.UpdateModelMappings(config.DefaultModelMappings())
	})
	if err := config.UpdateModelMappings([]config.ModelMappingRule{
		{Key: "custom-mini", Value: "claude-haiku-4.5"},
	}); err != nil {
		t.Fatalf("UpdateModelMappings: %v", err)
	}

	gotModel, gotThinking := ParseModelAndThinking("vendor/custom-mini-thinking", "-thinking")
	if gotModel != "claude-haiku-4.5" || !gotThinking {
		t.Fatalf("ParseModelAndThinking custom mapping = (%q, %v), want (%q, %v)", gotModel, gotThinking, "claude-haiku-4.5", true)
	}
}

// ! Guards the Claude Code (/v1/messages) path: the top-level composition flattener must
// ! leave ordinary tool schemas, and any nested oneOf/anyOf/allOf, completely untouched.
func TestEnsureObjectSchemaLeavesClaudeCodeToolSchemasIntact(t *testing.T) {
	const schemas = `[
	{"type":"object","properties":{"file_path":{"type":"string"},"limit":{"type":"integer"},"offset":{"type":"integer"}},"required":["file_path"]},
	{"type":"object","properties":{"command":{"type":"string"},"timeout":{"type":"number"},"run_in_background":{"type":"boolean"}},"required":["command"]},
	{"type":"object","properties":{
	   "files":{"anyOf":[{"type":"array","items":{"type":"object","properties":{"path":{"type":"string"}},"required":["path"]}},{"type":"object"}]},
	   "contract":{"anyOf":[{"const":"latest","type":"string"},{"pattern":"^[0-9]+$","type":"string"}]}},
	 "required":["files"]}
	]`

	var parsed []map[string]interface{}
	if err := json.Unmarshal([]byte(schemas), &parsed); err != nil {
		t.Fatalf("bad fixture: %v", err)
	}
	for i, schema := range parsed {
		got := ensureObjectSchema(schema).(map[string]interface{})
		if got["type"] != "object" {
			t.Fatalf("schema %d lost object root: %#v", i, got)
		}
		wantProps, _ := schema["properties"].(map[string]interface{})
		gotProps, ok := got["properties"].(map[string]interface{})
		if !ok || len(gotProps) != len(wantProps) {
			t.Fatalf("schema %d property set changed: %#v", i, got["properties"])
		}
		for _, key := range []string{"oneOf", "anyOf", "allOf"} {
			if _, present := got[key]; present {
				t.Fatalf("schema %d gained a root %s: %#v", i, key, got)
			}
		}
	}

	nested := ensureObjectSchema(parsed[2]).(map[string]interface{})["properties"].(map[string]interface{})
	for _, name := range []string{"files", "contract"} {
		prop := nested[name].(map[string]interface{})
		branches, ok := prop["anyOf"].([]interface{})
		if !ok || len(branches) != 2 {
			t.Fatalf("nested anyOf on %q was altered: %#v", name, prop)
		}
	}
}

// Live, Kiro answers 400 to a tool whose schema root is typed null, "", "array" or
// ["object","null"]; only "object" is taken.
func TestToolSchemaRootIsAlwaysAnObject(t *testing.T) {
	branches := []interface{}{map[string]interface{}{"properties": map[string]interface{}{"b": map[string]interface{}{"type": "string"}}}}
	for name, schema := range map[string]map[string]interface{}{
		"null":         {"type": nil},
		"empty":        {"type": ""},
		"array":        {"type": "array"},
		"nullable":     {"type": []interface{}{"object", "null"}},
		"string":       {"type": "string"},
		"missing":      {},
		"object":       {"type": "object"},
		"string oneOf": {"type": "string", "oneOf": branches},
	} {
		schema["properties"] = map[string]interface{}{"a": map[string]interface{}{"type": []interface{}{"string", "null"}}}
		declared := schema["type"]
		claude, _ := convertClaudeTools([]ClaudeTool{{Name: "run", InputSchema: schema}})
		openAI := OpenAITool{Type: "function"}
		openAI.Function.Name, openAI.Function.Parameters = "run", schema
		chat, _ := convertOpenAITools([]OpenAITool{openAI})
		for api, tools := range map[string][]KiroToolWrapper{"claude": claude, "openai": chat} {
			got := tools[0].ToolSpecification.InputSchema.JSON.(map[string]interface{})
			if got["type"] != "object" {
				t.Errorf("%s, root type %s: sent %#v", api, name, got["type"])
			}
			nested := got["properties"].(map[string]interface{})["a"].(map[string]interface{})
			if !reflect.DeepEqual(nested["type"], []interface{}{"string", "null"}) {
				t.Errorf("%s, root type %s: a property's own type became %#v", api, name, nested["type"])
			}
		}
		if !reflect.DeepEqual(schema["type"], declared) {
			t.Errorf("root type %s: the client's schema was changed", name)
		}
	}
}

func TestAnswerFromContentTakesACutThinkingBlockAsReasoning(t *testing.T) {
	for _, tc := range []struct {
		name, content, answer, reasoning string
	}{
		{"cut mid-thought", "<thinking>\nThe user asks 2+2", "", "\nThe user asks 2+2"},
		{"cut after a closed block", "<thinking>plan</thinking>\n<thinking>more", "", "planmore"},
		{"closed block", "<thinking>plan</thinking>\n\nFour.", "Four.", "plan"},
		{"answer quoting the tag", "Wrap it in a <thinking> tag", "Wrap it in a <thinking> tag", ""},
	} {
		answer, reasoning := answerFromContent(tc.content, "max_tokens")
		if answer != tc.answer || reasoning != tc.reasoning {
			t.Fatalf("%s: got answer %q reasoning %q, want %q and %q", tc.name, answer, reasoning, tc.answer, tc.reasoning)
		}
	}
}

// A parameter whose name is a schema keyword the cleaner drops ("required", "encrypted",
// "additionalProperties") is still a parameter: only real keywords are removed.
func TestEnsureObjectSchemaKeepsPropertiesNamedLikeKeywords(t *testing.T) {
	var schema map[string]interface{}
	if err := json.Unmarshal([]byte(`{"type":"object",
		"properties":{"name":{"type":"string"},"required":{"type":"boolean"},"encrypted":{"type":"boolean"},
			"options":{"type":"object","additionalProperties":false,"properties":{"additionalProperties":{"type":"string"}}}},
		"$defs":{"required":{"type":"string","additionalProperties":false}},
		"required":["name","required"]}`), &schema); err != nil {
		t.Fatalf("bad fixture: %v", err)
	}
	got := ensureObjectSchema(schema).(map[string]interface{})
	props := got["properties"].(map[string]interface{})
	for _, name := range []string{"name", "required", "encrypted", "options"} {
		if _, ok := props[name]; !ok {
			t.Fatalf("property %q was dropped: %#v", name, props)
		}
	}
	options := props["options"].(map[string]interface{})
	if _, ok := options["additionalProperties"]; ok {
		t.Fatalf("the additionalProperties keyword must still go: %#v", options)
	}
	if _, ok := options["properties"].(map[string]interface{})["additionalProperties"]; !ok {
		t.Fatalf("a property named additionalProperties was dropped: %#v", options)
	}
	def := got["$defs"].(map[string]interface{})["required"].(map[string]interface{})
	if _, ok := def["additionalProperties"]; ok {
		t.Fatalf("definitions are still cleaned: %#v", def)
	}
	if req, _ := got["required"].([]interface{}); len(req) != 2 {
		t.Fatalf("required list changed: %#v", got["required"])
	}
}

// Draft-07 dependencies maps property names like properties does, and data keywords hold values:
// cleaning keeps their keys as written.
func TestEnsureObjectSchemaKeepsDependencyNamesAndDataValues(t *testing.T) {
	var schema map[string]interface{}
	if err := json.Unmarshal([]byte(`{"type":"object",
		"properties":{"encrypted":{"type":"boolean"},
			"opts":{"type":"object","default":{"required":true,"encrypted":false,"additionalProperties":1},
				"enum":[{"encrypted":1}],"examples":[{"required":2}],"const":{"additionalProperties":3}}},
		"dependencies":{"encrypted":{"properties":{"key":{"type":"string","additionalProperties":false}}}}}`), &schema); err != nil {
		t.Fatalf("bad fixture: %v", err)
	}
	got := ensureObjectSchema(schema).(map[string]interface{})
	dep, ok := got["dependencies"].(map[string]interface{})["encrypted"].(map[string]interface{})
	if !ok {
		t.Fatalf("dependency on a property named encrypted was dropped: %#v", got["dependencies"])
	}
	if key := dep["properties"].(map[string]interface{})["key"].(map[string]interface{}); key["additionalProperties"] != nil {
		t.Fatalf("a dependency's schema is still cleaned: %#v", key)
	}
	opts := got["properties"].(map[string]interface{})["opts"].(map[string]interface{})
	if def := opts["default"].(map[string]interface{}); len(def) != 3 {
		t.Fatalf("default value changed: %#v", def)
	}
	if e := opts["enum"].([]interface{})[0].(map[string]interface{}); len(e) != 1 {
		t.Fatalf("enum value changed: %#v", e)
	}
	if e := opts["examples"].([]interface{})[0].(map[string]interface{}); len(e) != 1 {
		t.Fatalf("examples value changed: %#v", e)
	}
	if c := opts["const"].(map[string]interface{}); len(c) != 1 {
		t.Fatalf("const value changed: %#v", c)
	}
}

// A Chat Completions assistant refusal part reaches the model as its text, not raw JSON.
func TestOpenAIRefusalPartKeepsText(t *testing.T) {
	var content interface{}
	if err := json.Unmarshal([]byte(`[{"type":"refusal","refusal":"I can't help with that."}]`), &content); err != nil {
		t.Fatal(err)
	}
	if got := extractOpenAIMessageText(content); got != "I can't help with that." {
		t.Fatalf("refusal part text = %q", got)
	}
}
