package proxy

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"kiro-proxy/config"
)

const primingReply = "I will follow these instructions."

func userSays(text string) OpenAIMessage      { return OpenAIMessage{Role: "user", Content: text} }
func assistantSays(text string) OpenAIMessage { return OpenAIMessage{Role: "assistant", Content: text} }
func developerSays(text string) OpenAIMessage { return OpenAIMessage{Role: "developer", Content: text} }

// A developer message Codex adds in the middle of a conversation was lifted into the system
// prompt, ahead of the earlier turns.
func TestOpenAILaterSystemMessagesStayInPlace(t *testing.T) {
	lead := OpenAIMessage{Role: "system", Content: "LEAD"}
	for name, tc := range map[string]struct {
		messages []OpenAIMessage
		want     []string
	}{
		"leading only":     {[]OpenAIMessage{lead, developerSays("RULES"), userSays("ASK")}, []string{"LEAD\nRULES", primingReply, "ASK"}},
		"only system":      {[]OpenAIMessage{lead, developerSays("RULES")}, []string{"LEAD\nRULES", primingReply, minimalFallbackUserContent}},
		"after user":       {[]OpenAIMessage{lead, userSays("ASK"), developerSays("NOTE")}, []string{"LEAD", primingReply, "ASK\nNOTE"}},
		"before user":      {[]OpenAIMessage{lead, userSays("OLD"), assistantSays("PAST"), developerSays("NOTE"), userSays("ASK")}, []string{"LEAD", primingReply, "OLD", "PAST", "NOTE\nASK"}},
		"no system prompt": {[]OpenAIMessage{userSays("OLD"), assistantSays("PAST"), {Role: "system", Content: "NOTE"}, userSays("ASK")}, []string{"OLD", "PAST", "NOTE\nASK"}},
		"several":          {[]OpenAIMessage{userSays("OLD"), assistantSays("PAST"), developerSays("ONE"), developerSays("TWO"), userSays("ASK")}, []string{"OLD", "PAST", "ONE\nTWO\nASK"}},
		"between answers":  {[]OpenAIMessage{userSays("OLD"), assistantSays("PAST"), developerSays("NOTE"), assistantSays("MORE"), userSays("ASK")}, []string{"OLD", "PAST", "NOTE", "MORE", "ASK"}},
		"empty":            {[]OpenAIMessage{userSays("OLD"), assistantSays("PAST"), developerSays(""), userSays("ASK")}, []string{"OLD", "PAST", "ASK"}},
		"plain user turns": {[]OpenAIMessage{userSays("ONE"), userSays("TWO"), assistantSays("PAST"), userSays("ASK")}, []string{"ONE", "TWO", "PAST", "ASK"}},
		"content parts": {[]OpenAIMessage{userSays("OLD"), assistantSays("PAST"),
			{Role: "developer", Content: []interface{}{map[string]interface{}{"type": "text", "text": "NOTE"}}},
			{Role: "user", Content: []interface{}{map[string]interface{}{"type": "text", "text": "ASK"}}}}, []string{"OLD", "PAST", "NOTE\nASK"}},
	} {
		t.Run(name, func(t *testing.T) {
			req := &OpenAIRequest{Model: "claude-sonnet-4.5", Messages: tc.messages}
			before, _ := json.Marshal(req)
			if got := kiroTurnTexts(OpenAIToKiro(req, false)); !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("upstream turns = %#v, want %#v", got, tc.want)
			}
			if after, _ := json.Marshal(req); string(before) != string(after) {
				t.Fatal("conversion changed the client's request")
			}
		})
	}
}

// Kiro takes tool results only right after the call they answer, one user turn for all of them.
func TestOpenAILaterSystemMessageKeepsToolPairs(t *testing.T) {
	call := OpenAIMessage{Role: "assistant", ToolCalls: []ToolCall{testToolCall("call_1", "run", `{}`), testToolCall("call_2", "run", `{}`)}}
	one := OpenAIMessage{Role: "tool", ToolCallID: "call_1", Content: "FIRST"}
	two := OpenAIMessage{Role: "tool", ToolCallID: "call_2", Content: "SECOND"}
	note := developerSays("NOTE")
	for name, exchange := range map[string][]OpenAIMessage{
		"before the results":  {call, note, one, two},
		"between the results": {call, one, note, two},
		"after the results":   {call, one, two, note},
	} {
		t.Run(name, func(t *testing.T) {
			check := func(where string, call *KiroAssistantResponseMessage, answer *KiroUserInputMessage) {
				t.Helper()
				if call == nil || len(call.ToolUses) != 2 {
					t.Fatalf("%s: the turn before the results has no tool calls: %+v", where, call)
				}
				if answer.UserInputMessageContext == nil || len(answer.UserInputMessageContext.ToolResults) != 2 {
					t.Fatalf("%s: tool results not in one structured turn: %+v", where, answer)
				}
				if !strings.HasPrefix(answer.Content, "NOTE") || strings.Contains(answer.Content, "ASK") {
					t.Fatalf("%s: text next to the results = %q", where, answer.Content)
				}
			}
			tools := []OpenAITool{testOpenAIFunctionTool("run")}
			messages := append([]OpenAIMessage{userSays("START")}, exchange...)
			state := OpenAIToKiro(&OpenAIRequest{Model: "claude-sonnet-4.5", Tools: tools, Messages: messages}, false).ConversationState
			check("current turn", state.History[len(state.History)-1].AssistantResponseMessage, &state.CurrentMessage.UserInputMessage)

			for _, next := range [][]OpenAIMessage{{userSays("ASK")}, {assistantSays("DONE"), userSays("ASK")}} {
				later := OpenAIToKiro(&OpenAIRequest{Model: "claude-sonnet-4.5", Tools: tools, Messages: append(messages[:len(messages):len(messages)], next...)}, false).ConversationState
				check("history", later.History[1].AssistantResponseMessage, later.History[2].UserInputMessage)
				if got := later.CurrentMessage.UserInputMessage.Content; got != "ASK" {
					t.Fatalf("current turn = %q, want ASK", got)
				}
			}
		})
	}
}

// Each request must repeat the one before it: Kiro caches by prefix, and the conversation ID
// binds the conversation to its account.
func TestOpenAILaterSystemMessageKeepsThePromptPrefix(t *testing.T) {
	first := []OpenAIMessage{developerSays("RULES"), userSays("ASK 1")}
	second := append(first[:2:2], assistantSays("ANSWER 1"), developerSays("NOTE"), userSays("ASK 2"))
	third := append(second[:5:5], assistantSays("ANSWER 2"), developerSays("NOTE 2"), userSays("ASK 3"))
	var previous *KiroPayload
	for i, messages := range [][]OpenAIMessage{first, second, third} {
		payload := OpenAIToKiro(&OpenAIRequest{Model: "claude-sonnet-4.5", Messages: messages}, true)
		if previous != nil {
			sent, now := kiroTurnTexts(previous), kiroTurnTexts(payload)
			if !reflect.DeepEqual(now[:len(sent)], sent) {
				t.Fatalf("request %d starts with %#v, want %#v", i+1, now[:len(sent)], sent)
			}
			if payload.ConversationState.ConversationID != previous.ConversationState.ConversationID {
				t.Fatalf("request %d changed the conversation ID", i+1)
			}
		}
		previous = payload
	}
}

// A developer message is not what names the conversation, even where it comes before the first
// user message.
func TestOpenAIConversationIDComesFromTheUsersWords(t *testing.T) {
	id := func(note string) string {
		return OpenAIToKiro(&OpenAIRequest{Model: "claude-sonnet-4.5", Messages: []OpenAIMessage{
			assistantSays("Hello, how can I help?"), developerSays(note), userSays("ASK"),
		}}, false).ConversationState.ConversationID
	}
	if id("time 10:00") != id("time 10:05") {
		t.Fatal("the developer message changed the conversation ID")
	}
}

func TestStoredResponsesKeepInstructionsAndPrefix(t *testing.T) {
	turn := func(previous []OpenAIMessage, input string) *responsesPreparedRequest {
		t.Helper()
		prepared, msg := prepareResponsesRequest(&OpenAIResponsesRequest{
			Model: "claude-sonnet-4.5", Instructions: "INSTRUCTIONS", Input: json.RawMessage(input),
		}, previous)
		if msg != "" {
			t.Fatal(msg)
		}
		return prepared
	}
	first := turn(nil, `[{"role":"developer","content":"RULES"},{"role":"user","content":"ASK 1"}]`)
	stored := append(first.StoredMessages, assistantSays("ANSWER 1"))
	second := turn(stored, `[{"role":"developer","content":"NOTE"},{"role":"user","content":"ASK 2"}]`)

	one, two := OpenAIToKiro(&first.OpenAIRequest, false), OpenAIToKiro(&second.OpenAIRequest, false)
	want := []string{"INSTRUCTIONS\nRULES", primingReply, "ASK 1", "ANSWER 1", "NOTE\nASK 2"}
	if got := kiroTurnTexts(two); !reflect.DeepEqual(got, want) {
		t.Fatalf("second response sent %#v, want %#v", got, want)
	}
	if got := kiroTurnTexts(one); !reflect.DeepEqual(got, want[:3]) {
		t.Fatalf("first response sent %#v, want %#v", got, want[:3])
	}
	if one.ConversationState.ConversationID != two.ConversationState.ConversationID {
		t.Fatal("the second response changed the conversation ID")
	}
}

func TestOpenAILaterSystemMessagesGoThroughThePromptFilters(t *testing.T) {
	if err := config.Init(tempDBPath(t)); err != nil {
		t.Fatal(err)
	}
	rules := []config.PromptFilterRule{{ID: "r1", Name: "drop telemetry", Type: "lines-containing", Match: "TELEMETRY", Enabled: true}}
	if err := config.UpdatePromptFilterConfig(false, false, false, rules); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = config.UpdatePromptFilterConfig(false, false, false, nil) })
	got := kiroTurnTexts(OpenAIToKiro(&OpenAIRequest{Model: "claude-sonnet-4.5", Messages: []OpenAIMessage{
		developerSays("RULES\nTELEMETRY id=1"), userSays("TELEMETRY is my word"), assistantSays("PAST"),
		developerSays("TELEMETRY id=2"), developerSays("NOTE\nTELEMETRY id=3"), userSays("ASK"),
	}}, false))
	want := []string{"RULES", primingReply, "TELEMETRY is my word", "PAST", "NOTE\nASK"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("upstream turns = %#v, want %#v", got, want)
	}
}
