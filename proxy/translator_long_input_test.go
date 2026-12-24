package proxy

import (
	"fmt"
	"strings"
	"testing"
)

// Kiro answers an input over the model's window with CONTENT_LENGTH_EXCEEDS_THRESHOLD, and the
// client compacts on that error. A proxy that drops old turns hides it, and the model forgets.
func TestLongConversationReachesKiroWhole(t *testing.T) {
	const turns = 200
	filler := strings.Repeat("lorem ipsum dolor sit amet ", 400)
	question := "LAST_QUESTION " + strings.Repeat("é", 1<<20)
	var claude []ClaudeMessage
	var openai []OpenAIMessage
	var responses []interface{}
	add := func(role, text string) {
		claude = append(claude, ClaudeMessage{Role: role, Content: text})
		openai = append(openai, OpenAIMessage{Role: role, Content: text})
		responses = append(responses, map[string]interface{}{"role": role, "content": text})
	}
	for i := range turns {
		add("user", fmt.Sprintf("ASK_%d. %s", i, filler))
		add("assistant", fmt.Sprintf("REPLY_%d. %s", i, filler))
	}
	add("user", question)
	responsesMessages, err := responsesInputToMessages(mustJSON(t, responses))
	if err != nil {
		t.Fatal(err)
	}

	structured := OpenAIToKiro(&OpenAIRequest{Model: "claude-opus-4.8", Messages: openai}, false)
	attachStructuredOutput(structured, &structuredOutputSpec{}, false)
	for name, payload := range map[string]*KiroPayload{
		"claude":            ClaudeToKiro(&ClaudeRequest{Model: "claude-opus-4.8", MaxTokens: 100, Messages: claude}, false),
		"openai chat":       OpenAIToKiro(&OpenAIRequest{Model: "claude-opus-4.8", Messages: openai}, false),
		"responses":         OpenAIToKiro(&OpenAIRequest{Model: "claude-opus-4.8", Messages: responsesMessages}, false),
		"structured output": structured,
	} {
		t.Run(name, func(t *testing.T) {
			history := string(mustJSON(t, payload.ConversationState.History))
			for i := range turns {
				for _, want := range []string{fmt.Sprintf("ASK_%d.", i), fmt.Sprintf("REPLY_%d.", i)} {
					if !strings.Contains(history, want) {
						t.Fatalf("%s is missing from the history", want)
					}
				}
			}
			if got := payload.ConversationState.CurrentMessage.UserInputMessage.Content; !strings.Contains(got, question) {
				t.Fatalf("the current message was cut to %d bytes, want all %d", len(got), len(question))
			}
		})
	}
}

func TestLargeImageDoesNotReplaceUserText(t *testing.T) {
	//! A large image used to eat the whole text budget and the user's text became ".".
	text := "HEAD " + strings.Repeat("context ", 1000) + " TAIL"
	req := &ClaudeRequest{Model: "claude-sonnet-4.5", MaxTokens: 1024, Messages: []ClaudeMessage{
		{Role: "user", Content: []interface{}{
			map[string]interface{}{"type": "image", "source": map[string]interface{}{"type": "base64", "media_type": "image/png", "data": strings.Repeat("A", 1<<20)}},
			map[string]interface{}{"type": "text", "text": text},
		}},
	}}
	cur := ClaudeToKiro(req, false).ConversationState.CurrentMessage.UserInputMessage
	if cur.Content != text || len(cur.Images) != 1 {
		t.Fatalf("text lost next to a large image: images=%d content=%.40q", len(cur.Images), cur.Content)
	}
}

func TestOpenAIImageKeepsTextFormatting(t *testing.T) {
	text := "fix this:\n\nfunc main() {\n    fmt.Println(\"[Image 1]\")\n}"
	req := &OpenAIRequest{Model: "claude-sonnet-4.5", Messages: []OpenAIMessage{
		{Role: "user", Content: []interface{}{
			map[string]interface{}{"type": "text", "text": text},
			map[string]interface{}{"type": "image_url", "image_url": map[string]interface{}{"url": "data:image/png;base64," + testPNGBase64}},
		}},
	}}
	cur := OpenAIToKiro(req, false).ConversationState.CurrentMessage.UserInputMessage
	if cur.Content != text || len(cur.Images) != 1 {
		t.Fatalf("content = %q, images = %d", cur.Content, len(cur.Images))
	}
}
