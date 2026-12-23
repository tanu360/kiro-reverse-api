package proxy

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"
)

func openAIFilePart(data string) map[string]interface{} {
	return map[string]interface{}{"type": "file", "file": map[string]interface{}{"filename": "report.pdf", "file_data": openAIDataURL("application/pdf", data)}}
}

func openAIInputFilePart(data string) map[string]interface{} {
	return map[string]interface{}{"type": "input_file", "filename": "report.pdf", "file_data": openAIDataURL("application/pdf", data)}
}

// documentTokensOf is what the request estimate counts for the documents the translator
// reads from content.
func documentTokensOf(content interface{}) int {
	total := 0
	for _, doc := range extractDocuments(content) {
		total += estimateDocumentTokens(doc)
	}
	return total
}

// A user message's file used to count nothing beside text, and as its JSON, base64 included,
// without it. It now counts as the translator sends it to Kiro, a document, either way.
func TestOpenAIEstimateCountsAFileWithOrWithoutText(t *testing.T) {
	data := seededPDF(30<<10, 1)
	text := map[string]interface{}{"type": "text", "text": "Summarize the attached report."}
	image := map[string]interface{}{"type": "image_url", "image_url": map[string]interface{}{"url": openAIDataURL("image/png", seededPNG(t, 300, 250, 1))}}
	for name, file := range map[string]map[string]interface{}{"chat file": openAIFilePart(data), "responses input_file": openAIInputFilePart(data)} {
		docTokens := documentTokensOf([]interface{}{file})
		if docTokens == 0 {
			t.Fatalf("%s: the translator reads no document", name)
		}
		imageTokens, _ := estimateOpenAIImageTokens([]interface{}{image})
		textTokens := estimateApproxTokens("Summarize the attached report.")
		cases := []struct {
			name    string
			content []interface{}
			want    int
		}{
			{"alone", []interface{}{file}, docTokens},
			{"with text", []interface{}{text, file}, textTokens + docTokens},
			{"with text and an image", []interface{}{text, image, file}, textTokens + imageTokens + docTokens},
		}
		for _, tc := range cases {
			if got := estimateOpenAIMessageTokens(OpenAIMessage{Role: "user", Content: tc.content}); got != tc.want {
				t.Errorf("%s %s: estimate %d, want %d", name, tc.name, got, tc.want)
			}
		}
	}
}

// The estimate counts a message as the translator sends it for its role, so the profile of a
// history holding a file part counts what the estimate counts. Only a user message sends a file
// as a document; a tool result and a system message send their text, or their parts as JSON
// when there is none, and an assistant message its text alone.
func TestOpenAIEstimateCountsWhatEachRoleSends(t *testing.T) {
	file := openAIFilePart(seededPDF(8<<10, 1))
	text := map[string]interface{}{"type": "text", "text": "Here is the report."}
	call := ToolCall{ID: "call_01", Type: "function"}
	call.Function.Name, call.Function.Arguments = "Read", `{"file_path":"/repo/report.pdf"}`
	current := OpenAIMessage{Role: "user", Content: "Summarize it."}
	padding := []OpenAIMessage{{Role: "user", Content: strings.Repeat("The report covers the build pipeline. ", 150)}, {Role: "assistant", Content: "Noted."}}
	for name, content := range map[string][]interface{}{"with text": {text, file}, "alone": {file}} {
		documentOnly := 0
		if name == "alone" {
			documentOnly = estimateApproxTokens(documentOnlyUserContent)
		}
		for _, tc := range []struct {
			role     string
			messages []OpenAIMessage
			added    int // what the translator adds to the history around the message
		}{
			{"user", []OpenAIMessage{{Role: "user", Content: content}, {Role: "assistant", Content: "Read."}}, documentOnly},
			{"assistant", []OpenAIMessage{{Role: "user", Content: "Send the report."}, {Role: "assistant", Content: content}}, 0},
			{"tool", []OpenAIMessage{{Role: "user", Content: "Read the report."}, {Role: "assistant", ToolCalls: []ToolCall{call}}, {Role: "tool", ToolCallID: call.ID, Content: content}},
				estimateApproxTokens(minimalFallbackUserContent)},
			{"system", []OpenAIMessage{{Role: "system", Content: content}}, estimateApproxTokens("I will follow these instructions.")},
		} {
			before, after := padding, tc.messages
			if tc.role == "system" {
				// A system message is the system prompt only where it opens the conversation.
				before, after = after, before
			}
			messages := append(append(append([]OpenAIMessage(nil), before...), after...), current)
			req := &OpenAIRequest{Model: "claude-sonnet-4.5", Messages: messages, Tools: openAICodingTools()}
			history := estimateOpenAIRequestInputTokens(req, false) - estimateOpenAIMessageTokens(current)
			profile := newPromptCacheTracker(time.Hour).BuildOpenAIProfile(OpenAIToKiro(req, false), 1<<20)
			if profile == nil {
				t.Fatalf("%s %s: no cache profile", tc.role, name)
			}
			if counted := profile.Breakpoints[len(profile.Breakpoints)-1].CumulativeTokens; counted != history+tc.added {
				t.Errorf("%s message, file %s: profile counts %d tokens, want the estimate's %d and %d the translator adds",
					tc.role, name, counted, history, tc.added)
			}
		}
	}
}

// openAIResponsesFileTurn is a Responses conversation in which each earlier user turn
// attached one PDF, ending with a long current message.
func openAIResponsesFileTurn(t *testing.T, docs []string) *OpenAIRequest {
	t.Helper()
	input := []interface{}{map[string]interface{}{"type": "message", "role": "system", "content": strings.Repeat("You are a coding agent working in the user's repository. ", 150)}}
	for i, data := range docs {
		input = append(input,
			map[string]interface{}{"type": "message", "role": "user", "content": []interface{}{
				map[string]interface{}{"type": "input_text", "text": fmt.Sprintf("Check attachment %d.", i+1)},
				openAIInputFilePart(data),
			}},
			map[string]interface{}{"type": "message", "role": "assistant", "content": []interface{}{map[string]interface{}{"type": "output_text", "text": "Checked, it looks fine."}}},
		)
	}
	input = append(input, map[string]interface{}{"type": "message", "role": "user", "content": openAICurrentTurn + strings.Repeat("step ok: compile package\n", 300)})
	raw, _ := json.Marshal(input)
	prepared, msg := prepareResponsesRequest(&OpenAIResponsesRequest{Model: "claude-sonnet-4.5", Input: raw}, nil)
	if msg != "" {
		t.Fatal(msg)
	}
	return &prepared.OpenAIRequest
}

// History documents count in the profile as the request estimate counts them, so the profile
// covers what the estimate counts before the current message, and the reply the translator
// adds to the system prompt.
func TestOpenAICacheCountsHistoryFilesAsTheRequestEstimate(t *testing.T) {
	var docs []string
	var chatParts []interface{}
	for i := 0; i < 3; i++ {
		docs = append(docs, seededPDF(30<<10, int64(i+1)))
		chatParts = append(chatParts, openAIFilePart(docs[i]))
	}
	priming := estimateApproxTokens("I will follow these instructions.")
	for n := 1; n <= len(docs); n++ {
		for name, req := range map[string]*OpenAIRequest{"chat file": openAIChatTurn(chatParts[:n]), "responses input_file": openAIResponsesFileTurn(t, docs[:n])} {
			history := estimateOpenAIRequestInputTokens(req, false) - estimateOpenAIMessageTokens(req.Messages[len(req.Messages)-1])
			payload := OpenAIToKiro(req, false)
			sent := 0
			for _, msg := range payload.ConversationState.History {
				if msg.UserInputMessage != nil {
					sent += len(msg.UserInputMessage.Documents)
				}
			}
			profile := newPromptCacheTracker(time.Hour).BuildOpenAIProfile(payload, 1<<20)
			counted := profile.Breakpoints[len(profile.Breakpoints)-1].CumulativeTokens
			t.Logf("%s, %d documents: profile counts %d tokens, the request estimate %d before the current message", name, n, counted, history)
			if sent != n || counted != history+priming {
				t.Errorf("%s, %d documents (%d sent): profile counts %d tokens, want the request estimate's %d and %d for the priming reply",
					name, n, sent, counted, history, priming)
			}
		}
	}
}
