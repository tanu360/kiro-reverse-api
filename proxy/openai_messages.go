package proxy

import "strings"

func isOpenAISystemRole(role string) bool {
	//! "developer" is the newer OpenAI name for "system"; matching only "system" let developer
	//! messages fall through OpenAIToKiro's role switch and vanish.
	return role == "system" || role == "developer"
}

// splitOpenAISystemMessages returns the text of the system messages that open the conversation,
// which make the system prompt, and the other messages. A later system message (Codex adds
// developer ones as it goes) stays where it is, as text in a user turn, as
// normalizeClaudeMessageRoles does for /v1/messages: in the system prompt it changed the start
// of the prompt, and Kiro's prompt cache lost the whole conversation. It joins the user message
// next to it, or the turn of the tool results before it, or is a user turn of its own; between
// a tool call and its results it waits for the last result. The input is not mutated.
func splitOpenAISystemMessages(messages []OpenAIMessage) (string, []OpenAIMessage) {
	var leading, waiting []string
	rest := make([]OpenAIMessage, 0, len(messages))
	placeWaiting := func() {
		text := strings.Join(waiting, "\n")
		waiting = nil
		switch last := len(rest) - 1; {
		case text == "":
		case rest[last].Role == "tool":
			rest[last].turnText = text
		case rest[last].Role == "user":
			rest[last].Content = joinMessageContent(rest[last].Content, text)
		default:
			rest = append(rest, OpenAIMessage{Role: "user", Content: text})
		}
	}
	for _, msg := range messages {
		if isOpenAISystemRole(msg.Role) {
			text := extractOpenAIMessageText(msg.Content)
			if len(rest) > 0 {
				//! The caller filters the system prompt; these used to be part of it.
				text = applyPromptFilters(text)
			}
			switch {
			case text == "":
			case len(rest) == 0:
				leading = append(leading, text)
			default:
				waiting = append(waiting, text)
			}
			continue
		}
		if len(waiting) > 0 && msg.Role != "tool" {
			placeWaiting()
			if last := len(rest) - 1; msg.Role == "user" && rest[last].Role == "user" {
				rest[last].Content = joinMessageContent(rest[last].Content, msg.Content)
				continue
			}
		}
		rest = append(rest, msg)
	}
	placeWaiting()
	return strings.Join(leading, "\n"), rest
}
