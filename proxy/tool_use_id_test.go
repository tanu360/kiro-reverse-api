package proxy

import (
	"encoding/json"
	"regexp"
	"strings"
	"testing"
)

var kiroToolUseIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

func TestKiroToolUseIDKeepsValidAndEmptyIDs(t *testing.T) {
	for _, id := range []string{"", "toolu_01ABC", "call_abc-123", "tooluse_" + strings.Repeat("a", 56)} {
		if got := kiroToolUseID(id); got != id {
			t.Errorf("kiroToolUseID(%q) = %q, want it unchanged", id, got)
		}
	}
}

func TestKiroToolUseIDMapsIDsKiroRejects(t *testing.T) {
	for _, id := range []string{
		"functions.read:0",
		"call.123",
		"call/123",
		"call 123",
		"call.with:invalid/字符 space",
		strings.Repeat("a", 65),
	} {
		got := kiroToolUseID(id)
		if !kiroToolUseIDPattern.MatchString(got) || !strings.HasPrefix(got, "toolu_") {
			t.Errorf("kiroToolUseID(%q) = %q, want a toolu_ ID Kiro accepts", id, got)
		}
		if again := kiroToolUseID(id); again != got {
			t.Errorf("kiroToolUseID(%q) is not stable: %q then %q", id, got, again)
		}
	}
	if kiroToolUseID("call.1") == kiroToolUseID("call.2") {
		t.Fatal("two different IDs must not map to one")
	}
}

// toolUseIDsIn returns every toolUseId the payload sends to Kiro.
func toolUseIDsIn(t *testing.T, payload *KiroPayload) []string {
	t.Helper()
	body, err := json.Marshal(payload)
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}
	var ids []string
	for _, m := range regexp.MustCompile(`"toolUseId":"([^"]*)"`).FindAllStringSubmatch(string(body), -1) {
		ids = append(ids, m[1])
	}
	return ids
}

func assertOnePairedKiroID(t *testing.T, ids []string, original string) {
	t.Helper()
	if len(ids) < 2 {
		t.Fatalf("expected the call and its result to be sent structured, got IDs %v", ids)
	}
	for _, id := range ids {
		if id != ids[0] {
			t.Fatalf("call and result IDs must stay paired, got %v", ids)
		}
	}
	if ids[0] == original || !kiroToolUseIDPattern.MatchString(ids[0]) {
		t.Fatalf("expected %q mapped to an ID Kiro accepts, got %q", original, ids[0])
	}
}

func TestClaudeToKiroMapsToolCallIDsKiroRejects(t *testing.T) {
	const original = "functions.read:0"
	var req ClaudeRequest
	if err := json.Unmarshal([]byte(`{
		"model": "claude-sonnet-4.5",
		"max_tokens": 1024,
		"messages": [
			{"role": "user", "content": "read the file"},
			{"role": "assistant", "content": [{"type": "tool_use", "id": "`+original+`", "name": "read", "input": {"path": "a.go"}}]},
			{"role": "user", "content": [{"type": "tool_result", "tool_use_id": "`+original+`", "content": "package a"}]}
		],
		"tools": [{"name": "read", "description": "Read a file", "input_schema": {"type": "object", "properties": {"path": {"type": "string"}}}}]
	}`), &req); err != nil {
		t.Fatalf("decode request: %v", err)
	}
	assertOnePairedKiroID(t, toolUseIDsIn(t, ClaudeToKiro(&req, false)), original)
}

func TestOpenAIToKiroMapsToolCallIDsKiroRejects(t *testing.T) {
	const original = "functions.read:0"
	var req OpenAIRequest
	if err := json.Unmarshal([]byte(`{
		"model": "claude-sonnet-4.5",
		"messages": [
			{"role": "user", "content": "read the file"},
			{"role": "assistant", "content": null, "tool_calls": [{"id": "`+original+`", "type": "function", "function": {"name": "read", "arguments": "{\"path\":\"a.go\"}"}}]},
			{"role": "tool", "tool_call_id": "`+original+`", "content": "package a"}
		],
		"tools": [{"type": "function", "function": {"name": "read", "description": "Read a file", "parameters": {"type": "object", "properties": {"path": {"type": "string"}}}}}]
	}`), &req); err != nil {
		t.Fatalf("decode request: %v", err)
	}
	assertOnePairedKiroID(t, toolUseIDsIn(t, OpenAIToKiro(&req, false)), original)
}

func TestToolReferenceResultNamesTheLoadedTools(t *testing.T) {
	// Claude Code's ToolSearch answers with tool_reference blocks; the model must see which
	// tools are now callable, by the names Kiro knows them under.
	text, images := extractToolResultContent([]interface{}{
		map[string]interface{}{"type": "tool_reference", "tool_name": "mcp__github__create_issue"},
		map[string]interface{}{"type": "tool_reference", "tool_name": "Read"},
	})
	if len(images) != 0 {
		t.Fatalf("expected no images, got %d", len(images))
	}
	if text != "Loaded tools, now callable: mcpGithubCreateIssue, read" {
		t.Fatalf("unexpected tool_reference text %q", text)
	}
}

func TestToolReferenceResultKeepsTextBesideIt(t *testing.T) {
	text, _ := extractToolResultContent([]interface{}{
		map[string]interface{}{"type": "text", "text": "Found 1 tool."},
		map[string]interface{}{"type": "tool_reference", "tool_name": "Read"},
	})
	if text != "Found 1 tool.\n\nLoaded tools, now callable: read" {
		t.Fatalf("unexpected text %q", text)
	}
}
