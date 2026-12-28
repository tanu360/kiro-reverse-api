package proxy

import (
	"encoding/json"
	"fmt"
	"strings"
)

//! A content block, content part or input item of a type the proxy cannot read is replaced by a
//! short note, so the model can say that it did not see it. Refusing it, as Anthropic does with
//! an unknown type, would fail every later turn of the conversation too. When nothing readable is
//! left, the request is refused, and the refusal names the first item: "at least one non-empty
//! user message is required" sent the client looking in the wrong place.

// unreadNoteFreeTypes are block types a user turn or tool result can hold that say nothing the
// model misses: copies of its own turns, tool references and changes of the tool list (read
// apart), and Claude Code's edits of Anthropic's prompt cache.
var unreadNoteFreeTypes = map[string]bool{
	"tool_use": true, "server_tool_use": true, "web_search_tool_result": true,
	"tool_reference": true, "tool_addition": true, "tool_removal": true, "cache_edits": true,
}

// withUnreadableNotes is content with a text note in place of each block the proxy cannot read,
// in tool results too. The caller's content is left as it is.
func withUnreadableNotes(content interface{}) interface{} {
	blocks, ok := content.([]interface{})
	if !ok {
		return content
	}
	out := make([]interface{}, len(blocks))
	for i, b := range blocks {
		out[i] = b
		block, ok := b.(map[string]interface{})
		if !ok {
			continue
		}
		if block["type"] == "tool_result" {
			result := make(map[string]interface{}, len(block))
			for key, value := range block {
				result[key] = value
			}
			result["content"] = withUnreadableNotes(block["content"])
			out[i] = result
		} else if text := textForUnreadableBlock(block); text != "" {
			out[i] = map[string]interface{}{"type": "text", "text": text}
		}
	}
	return out
}

// textForUnreadableBlock is the text the model gets for a block no translation reads: the words
// it holds, else a note. "" when the block is read, or not worth a note.
func textForUnreadableBlock(block map[string]interface{}) string {
	kind, _ := block["type"].(string)
	switch {
	case kind == "" || unreadNoteFreeTypes[kind] || isReasoningPartType(kind):
		return ""
	case kind == "document" || kind == "file" || kind == "input_file":
		//! A file ID or a URL names a file only the client's own provider can open.
		if extractImageFromOpenAIPart(block) != nil || kiroDocumentFromBlock(block) != nil {
			return ""
		}
	case claudeReadableBlocks[kind] || openAIReadableParts[kind] || extractImageFromClaudeBlock(block) != nil:
		return ""
	case kind == "search_result":
		text, _ := extractToolResultContent(block["content"])
		return fmt.Sprintf("\n[Search result: %s (%s)]\n%s\n", firstString(block["title"]), firstString(block["source"]), text)
	default:
		if text, _ := block["text"].(string); strings.TrimSpace(text) != "" {
			return text
		}
	}
	return fmt.Sprintf("\n[%s content omitted: this proxy cannot read it]\n", kind)
}

// claudeReadableBlocks are the content block types the Messages translation reads.
var claudeReadableBlocks = map[string]bool{
	"text": true, "input_text": true, "image": true, "image_url": true, "input_image": true,
	"document": true, "file": true, "input_file": true, "tool_result": true, "tool_use": true,
	"server_tool_use": true, "web_search_tool_result": true, "thinking": true, "redacted_thinking": true,
}

// openAIReadableParts are the content part types the Chat and Responses translations read.
var openAIReadableParts = map[string]bool{
	"text": true, "input_text": true, "output_text": true, "refusal": true, "image": true,
	"image_url": true, "input_image": true, "file": true, "input_file": true,
}

// responsesReadableItems are the input item types responseInputItemToMessages turns into messages.
var responsesReadableItems = map[string]bool{
	"": true, "message": true, "additional_tools": true, "agent_message": true, "input_text": true,
	"output_text": true, "function_call": true, "function_call_output": true, "custom_tool_call": true,
	"custom_tool_call_output": true, "tool_search_call": true, "tool_search_output": true,
}

// unreadableType says why the proxy skipped value, named by field, or "" when it reads its type.
func unreadableType(field string, value interface{}, readable map[string]bool) string {
	obj, ok := value.(map[string]interface{})
	if !ok {
		return ""
	}
	switch kind := obj["type"].(type) {
	case nil:
		return field + " has no type, so this proxy cannot read it"
	case string:
		if strings.TrimSpace(kind) == "" {
			return field + " has no type, so this proxy cannot read it"
		}
		if !readable[kind] {
			return fmt.Sprintf("%s has type %q, which this proxy cannot read", field, kind)
		}
		return ""
	default:
		return fmt.Sprintf("%s.type must be a string, not %s", field, jsonValueKind(kind))
	}
}

// unreadableClaudeBlock names the first block of a user turn that the proxy skipped, in the
// Messages API's field names. A mid-conversation "system" entry is folded into a user turn.
func unreadableClaudeBlock(messages []ClaudeMessage) string {
	for i, message := range messages {
		if message.Role != "user" && message.Role != "system" {
			continue
		}
		blocks, _ := message.Content.([]interface{})
		for j, block := range blocks {
			if msg := unreadableType(fmt.Sprintf("messages.%d.content.%d", i, j), block, claudeReadableBlocks); msg != "" {
				return msg
			}
		}
	}
	return ""
}

// unreadableChatPart names the first content part of a user message that the proxy skipped.
func unreadableChatPart(messages []OpenAIMessage) string {
	for i, message := range messages {
		if message.Role != "user" {
			continue
		}
		parts, _ := message.Content.([]interface{})
		for j, part := range parts {
			if msg := unreadableType(fmt.Sprintf("messages[%d].content[%d]", i, j), part, openAIReadableParts); msg != "" {
				return msg
			}
		}
	}
	return ""
}

// unreadableResponsesInput names the first input item, or content part of a user message item,
// that the proxy skipped, as the client wrote the input.
func unreadableResponsesInput(raw json.RawMessage) string {
	var items []interface{}
	fields := []string{}
	if err := json.Unmarshal(raw, &items); err == nil {
		for i := range items {
			fields = append(fields, fmt.Sprintf("input[%d]", i))
		}
	} else {
		var obj map[string]interface{}
		if json.Unmarshal(raw, &obj) != nil {
			return ""
		}
		items, fields = []interface{}{obj}, []string{"input"}
	}
	for i, item := range items {
		obj, ok := item.(map[string]interface{})
		if !ok {
			continue
		}
		itemType, _ := obj["type"].(string)
		role, _ := obj["role"].(string)
		role = normalizeResponsesRole(role)
		if role == "" {
			if !responsesReadableItems[itemType] {
				return fmt.Sprintf("%s has type %q, which this proxy cannot read", fields[i], itemType)
			}
			if itemType != "" && itemType != "message" {
				continue
			}
		} else if role != "user" {
			continue
		}
		parts, _ := obj["content"].([]interface{})
		for j, part := range parts {
			if msg := unreadableType(fmt.Sprintf("%s.content[%d]", fields[i], j), part, openAIReadableParts); msg != "" {
				return msg
			}
		}
	}
	return ""
}
