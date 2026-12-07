package proxy

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

// readFileResult is what a Read tool call returns: source code, whose quotes, backslashes and
// newlines JSON escapes.
var readFileResult = strings.Repeat("func main() {\n\tfor i, name := range []string{\"a\", \"b\"} {\n\t\tfmt.Printf(\"%d: %q\\n\", i, name)\n\t}\n}\n", 12)

var claudeCodeTools = []ClaudeTool{
	{
		Name:        "Read",
		Description: "Reads a file from the local filesystem.",
		InputSchema: map[string]interface{}{"type": "object", "properties": map[string]interface{}{"file_path": map[string]interface{}{"type": "string", "description": "The absolute path to the file to read"}}, "required": []interface{}{"file_path"}},
	},
	{
		Name:        "Bash",
		Description: "Executes a bash command and returns its output.",
		InputSchema: map[string]interface{}{"type": "object", "properties": map[string]interface{}{"command": map[string]interface{}{"type": "string"}, "timeout": map[string]interface{}{"type": "number"}}, "required": []interface{}{"command"}},
	},
}

// claudeCodeTextTurn is turn n (1-based) of a text-only Claude Code session: a billing header
// and a cached system prompt, tools, and turns that read a file and answer, with cache_control
// on the newest block only.
func claudeCodeTextTurn(n int) *ClaudeRequest {
	text := func(s string) map[string]interface{} { return map[string]interface{}{"type": "text", "text": s} }
	var msgs []ClaudeMessage
	for i := 1; i <= n; i++ {
		id := fmt.Sprintf("toolu_%02d", i)
		msgs = append(msgs,
			ClaudeMessage{Role: "user", Content: []interface{}{text(fmt.Sprintf("Step %d: the \"loop\" in main.go prints twice. Fix it.", i))}},
			ClaudeMessage{Role: "assistant", Content: []interface{}{
				text("I'll read the file first."),
				map[string]interface{}{"type": "tool_use", "id": id, "name": "Read", "input": map[string]interface{}{"file_path": "/repo/main.go"}},
			}},
			ClaudeMessage{Role: "user", Content: []interface{}{
				map[string]interface{}{"type": "tool_result", "tool_use_id": id, "content": readFileResult},
			}},
		)
		if i < n {
			msgs = append(msgs, ClaudeMessage{Role: "assistant", Content: []interface{}{text("The loop is fine; the call below it runs it again:\n```go\n" + readFileResult[:200] + "\n```")}})
		}
	}
	last := msgs[len(msgs)-1].Content.([]interface{})
	last[len(last)-1].(map[string]interface{})["cache_control"] = ephemeralCacheControl()
	return &ClaudeRequest{
		Model: "claude-sonnet-4.5",
		System: []interface{}{
			text("x-anthropic-billing-header: cc_version=2.1.87.1; cc_entrypoint=cli; cch=7f3a;"),
			map[string]interface{}{"type": "text", "text": strings.Repeat("You are Claude Code, Anthropic's official CLI for Claude.\nUse the tools below to help the user with \"software engineering\" tasks.\n", 50), "cache_control": ephemeralCacheControl()},
		},
		Tools:    claudeCodeTools,
		Messages: msgs,
	}
}

// The profile counts every block as the request estimate counts it, so its total is the
// estimate. It used to count each block's JSON, keys and escapes included: a text-only
// Claude Code turn came to about a quarter more than the estimate.
func TestPromptCacheProfileCountsTheRequestEstimate(t *testing.T) {
	stringSystem := &ClaudeRequest{
		Model:  "claude-sonnet-4.5",
		System: strings.Repeat("Answer \"briefly\".\n", 200),
		Tools:  []ClaudeTool{{Name: "Read", Description: "Reads a file.", InputSchema: map[string]interface{}{"type": "object"}}},
		Messages: []ClaudeMessage{
			{Role: "user", Content: []interface{}{map[string]interface{}{"type": "text", "text": "What does main.go print?", "cache_control": ephemeralCacheControl()}}},
			{Role: "assistant", Content: readFileResult},
			{Role: "user", Content: "And with \"-v\"?"},
		},
	}
	thinkingHistory := claudeCodeTextTurn(3)
	thinkingHistory.Messages[1].Content = append([]interface{}{
		map[string]interface{}{"type": "thinking", "thinking": "The loop runs \"twice\": once here, once in init().", "signature": "EqQBCkYIBxgCKkDx"},
		map[string]interface{}{"type": "redacted_thinking", "data": "EmwKAhgBEgy3va3pzix/LafPsn4aDFIT2Xlxh0L5L8rLVyIwxtE3rAFBa8cr"},
	}, thinkingHistory.Messages[1].Content.([]interface{})...)
	//! A marker only mid-history: the message ends after it are breakpoints too.
	midHistory := claudeCodeTextTurn(3)
	midHistory.System = midHistory.System.([]interface{})[1].(map[string]interface{})["text"]
	for _, msg := range midHistory.Messages {
		for _, block := range msg.Content.([]interface{}) {
			delete(block.(map[string]interface{}), "cache_control")
		}
	}
	midHistory.Messages[2].Content.([]interface{})[0].(map[string]interface{})["cache_control"] = ephemeralCacheControl()
	cases := map[string]*ClaudeRequest{
		"string system and content": stringSystem,
		"thinking in history":       thinkingHistory,
		"marker only mid-history":   midHistory,
		"thinking":                  cloneClaudeRequestForThinking(claudeCodeTextTurn(2), true),
		"screenshots":               claudeCodeScreenshotTurn([]interface{}{cacheImageBlock("image/png", seededPNG(t, 600, 400, 1))}),
		"documents":                 claudeCodeScreenshotTurn([]interface{}{cacheDocumentBlock("application/pdf", seededPDF(10<<10, 1))}),
	}
	for n := 1; n <= 4; n++ {
		cases[fmt.Sprintf("text turn %d", n)] = claudeCodeTextTurn(n)
	}
	for name, req := range cases {
		estimate := estimateClaudeRequestInputTokens(req)
		counted := 0
		for _, block := range flattenClaudeCacheBlocks(req) {
			counted += block.Tokens
		}
		profile := newPromptCacheTracker(time.Hour).BuildClaudeProfile(req, estimate)
		last := profile.Breakpoints[len(profile.Breakpoints)-1].CumulativeTokens
		t.Logf("%s: blocks count %d tokens, the request estimate %d", name, counted, estimate)
		if counted != estimate || last != estimate || profile.TotalInputTokens != estimate {
			t.Errorf("%s: blocks count %d tokens, last breakpoint %d, profile total %d; want the request estimate %d",
				name, counted, last, profile.TotalInputTokens, estimate)
		}
	}
}

// Each turn's usage adds up to its estimate, and from the second turn on, the cache read is
// the whole previous turn, which this one starts with, up to the 85% of a turn a read covers.
func TestPromptCacheUsageOfATextConversationAddsUpToTheEstimate(t *testing.T) {
	var turns []*ClaudeRequest
	for n := 1; n <= 4; n++ {
		turns = append(turns, claudeCodeTextTurn(n))
	}
	usage := replayClaudeTurns(turns)
	for i, u := range usage {
		t.Logf("turn %d: input=%d cache_creation=%d cache_read=%d (estimate %d)", i+1, u.input, u.creation, u.read, u.total)
		if sum := u.input + u.creation + u.read; sum != u.total {
			t.Errorf("turn %d: input %d + cache_creation %d + cache_read %d = %d, want the estimate %d", i+1, u.input, u.creation, u.read, sum, u.total)
		}
		if i == 0 && (u.read != 0 || u.creation == 0) {
			t.Errorf("turn 1: cache_read %d cache_creation %d, want a write and no read", u.read, u.creation)
		}
		if want := min(usage[max(i-1, 0)].total, int(float64(u.total)*0.85)); i > 0 && u.read != want {
			t.Errorf("turn %d: cache_read %d, want %d of the previous turn's %d", i+1, u.read, want, usage[i-1].total)
		}
	}
}

// openAITextTurn is turn n (1-based) of a text-only Chat Completions session: a system prompt,
// tools, and turns that call a tool and answer, ending with the current user message.
func openAITextTurn(n int) *OpenAIRequest {
	msgs := []OpenAIMessage{{Role: "system", Content: strings.Repeat("You are a coding agent.\nUse the tools below to help the user with \"software engineering\" tasks.\n", 50)}}
	for i := 1; i <= n; i++ {
		msgs = append(msgs, OpenAIMessage{Role: "user", Content: fmt.Sprintf("Step %d: the \"loop\" in main.go prints twice. Fix it.", i)})
		if i == n {
			break
		}
		id := fmt.Sprintf("call_%02d", i)
		call := ToolCall{ID: id, Type: "function"}
		call.Function.Name = "Read"
		call.Function.Arguments = `{"file_path":"/repo/main.go"}`
		msgs = append(msgs,
			OpenAIMessage{Role: "assistant", Content: "I'll read the file first.", ToolCalls: []ToolCall{call}},
			OpenAIMessage{Role: "tool", ToolCallID: id, Content: readFileResult},
			OpenAIMessage{Role: "assistant", Content: "The loop is fine; the call below it runs it again:\n```go\n" + readFileResult[:200] + "\n```"},
		)
	}
	return &OpenAIRequest{Model: "claude-sonnet-4.5", Messages: msgs, Tools: openAICodingTools()}
}

// openAICodingTools is claudeCodeTools as Chat Completions tools.
func openAICodingTools() []OpenAITool {
	var tools []OpenAITool
	for _, tool := range claudeCodeTools {
		var openAITool OpenAITool
		openAITool.Type = "function"
		openAITool.Function.Name = tool.Name
		openAITool.Function.Description = tool.Description
		openAITool.Function.Parameters = tool.InputSchema
		tools = append(tools, openAITool)
	}
	return tools
}

// openAITextHistoryTokens is the request estimate of turn n before its current message, plus
// the text the translator adds to it: the reply to the system prompt, and the line standing
// for the user's text in each message that only returns tool results.
func openAITextHistoryTokens(n int, thinking bool) int {
	req := openAITextTurn(n)
	return estimateOpenAIRequestInputTokens(req, thinking) - estimateOpenAIMessageTokens(req.Messages[len(req.Messages)-1]) +
		estimateApproxTokens("I will follow these instructions.") + (n-1)*estimateApproxTokens(minimalFallbackUserContent)
}

// The profile covers everything but the current message, each part counted as the request
// estimate counts it. It used to count the history's JSON, keys and escapes included: about a
// third more. With thinking on, the estimate counts the thinking prompt the translator puts
// before the system prompt; joined to it, the two count within 2 tokens of their sum.
func TestOpenAICacheProfileCountsTheRequestEstimate(t *testing.T) {
	for _, thinking := range []bool{false, true} {
		slack := 0
		if thinking {
			slack = 2
		}
		for n := 2; n <= 5; n++ {
			profile := newPromptCacheTracker(time.Hour).BuildOpenAIProfile(OpenAIToKiro(openAITextTurn(n), thinking), 1<<20)
			counted, want := profile.Breakpoints[len(profile.Breakpoints)-1].CumulativeTokens, openAITextHistoryTokens(n, thinking)
			t.Logf("thinking %v, turn %d: profile counts %d tokens, the request estimate %d before the current message", thinking, n, counted, want)
			if counted < want-slack || counted > want+slack {
				t.Errorf("thinking %v, turn %d: profile counts %d tokens, want the %d the request estimate counts before the current message",
					thinking, n, counted, want)
			}
		}
	}
}

// From the second turn on, the cached tokens are the previous turn's history and the written
// ones what this turn added to it, never the current message. The input is Kiro's count,
// which adds Kiro's own system prompt to the prompt (prompt_overhead.go).
func TestOpenAICacheUsageOfATextConversationMatchesTheEstimate(t *testing.T) {
	const kiroSystemPrompt = 4100
	tracker := newPromptCacheTracker(time.Hour)
	previous := 0
	for n := 2; n <= 5; n++ {
		req := openAITextTurn(n)
		input := estimateOpenAIRequestInputTokens(req, false) + kiroSystemPrompt
		details := resolveOpenAICacheUsage(tracker, "acct-1", OpenAIToKiro(req, false), input)
		history := openAITextHistoryTokens(n, false)
		if details == nil {
			t.Fatalf("turn %d: no cache usage", n)
		}
		t.Logf("turn %d: cached=%d written=%d (input %d, history %d)", n, details.CachedTokens, details.CacheWriteTokens, input, history)
		if details.CachedTokens != previous || details.CachedTokens+details.CacheWriteTokens != history {
			t.Errorf("turn %d: cached %d written %d, want the previous history %d cached and the %d-token history in all",
				n, details.CachedTokens, details.CacheWriteTokens, previous, history)
		}
		previous = history
	}
}
