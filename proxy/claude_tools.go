package proxy

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
)

// unrunnableServerTools are the type prefixes of the tools Anthropic runs on its own servers
// and neither Kiro nor this proxy can. Offered to the model as plain functions they came back
// as calls no client answers. web_search is missing here because Kiro's own search runs it;
// bash, text_editor, computer and memory run in the client.
var unrunnableServerTools = []string{"advisor_", "web_fetch_", "code_execution_", "tool_search_tool_", "mcp_toolset"}

func isUnrunnableServerTool(tool ClaudeTool) bool {
	kind := strings.ToLower(strings.TrimSpace(tool.Type))
	return slices.ContainsFunc(unrunnableServerTools, func(prefix string) bool { return strings.HasPrefix(kind, prefix) })
}

// settleClaudeTools leaves in req.Tools the tools the model can call on this turn: those the
// conversation added or removed on the way are applied, and server tools nobody here runs are
// dropped. It returns why the request is refused, or "".
func settleClaudeTools(req *ClaudeRequest) string {
	tools := changedClaudeTools(req.Tools, req.Messages)
	runnable := slices.DeleteFunc(slices.Clone(tools), isUnrunnableServerTool)
	if kind, name := claudeToolChoice(req.ToolChoice); kind == "tool" {
		named := func(tool ClaudeTool) bool { return tool.Name == name }
		if slices.ContainsFunc(tools, named) && !slices.ContainsFunc(runnable, named) {
			return fmt.Sprintf("tool_choice names %q, a server tool this proxy cannot run", name)
		}
	}
	req.Tools = runnable
	return ""
}

// changedClaudeTools applies the tool_addition and tool_removal blocks of the conversation's
// system messages to tools. Kiro takes one tool list per request, so only their outcome counts.
func changedClaudeTools(tools []ClaudeTool, messages []ClaudeMessage) []ClaudeTool {
	tools = slices.Clone(tools)
	removed := make(map[string]bool)
	for _, message := range messages {
		if message.Role != "system" {
			continue
		}
		blocks, _ := message.Content.([]interface{})
		for _, b := range blocks {
			block, _ := b.(map[string]interface{})
			change, _ := block["tool"].(map[string]interface{})
			name := firstString(change["name"])
			switch block["type"] {
			case "tool_removal":
				removed[name] = true
			case "tool_addition":
				if added, ok := inlineClaudeTool(change); ok {
					name = added.Name
					tools = slices.DeleteFunc(tools, func(tool ClaudeTool) bool { return tool.Name == name })
					tools = append(tools, added)
				}
				delete(removed, name)
			}
		}
	}
	return slices.DeleteFunc(tools, func(tool ClaudeTool) bool { return removed[tool.Name] })
}

// inlineClaudeTool is the tool a tool_addition defines by value (type tool_definition).
func inlineClaudeTool(change map[string]interface{}) (ClaudeTool, bool) {
	definition, ok := change["definition"].(map[string]interface{})
	if !ok {
		return ClaudeTool{}, false
	}
	raw, err := json.Marshal(definition)
	if err != nil {
		return ClaudeTool{}, false
	}
	var tool ClaudeTool
	if err := unmarshalExact(raw, &tool); err != nil || strings.TrimSpace(tool.Name) == "" {
		return ClaudeTool{}, false
	}
	return tool, true
}
