package proxy

import (
	"encoding/json"
	"testing"
)

// The conversation ID follows the session the client names, on every API: chats that open
// with the same words stay apart, and the turns of one chat stay together.
func TestConversationIDFollowsTheClientsSession(t *testing.T) {
	claude := func(session, messages string) string {
		var req ClaudeRequest
		body := `{"model":"claude-sonnet-4.5","max_tokens":16,"metadata":{"user_id":` + session + `},"messages":[` + messages + `]}`
		if err := json.Unmarshal([]byte(body), &req); err != nil {
			t.Fatal(err)
		}
		return ClaudeToKiro(&req, false).ConversationState.ConversationID
	}
	chat := func(session, messages string) string {
		var req OpenAIRequest
		body := `{"model":"claude-sonnet-4.5","prompt_cache_key":` + session + `,"messages":[` + messages + `]}`
		if err := json.Unmarshal([]byte(body), &req); err != nil {
			t.Fatal(err)
		}
		return OpenAIToKiro(&req, false).ConversationState.ConversationID
	}
	responses := func(session, messages string) string {
		var req OpenAIResponsesRequest
		body := `{"model":"claude-sonnet-4.5","prompt_cache_key":` + session + `,"input":[` + messages + `]}`
		if err := json.Unmarshal([]byte(body), &req); err != nil {
			t.Fatal(err)
		}
		prepared, msg := prepareResponsesRequest(&req, nil)
		if msg != "" {
			t.Fatal(msg)
		}
		return OpenAIToKiro(&prepared.OpenAIRequest, false).ConversationState.ConversationID
	}
	const first = `{"role":"user","content":"fix the bug"}`
	const later = first + `,{"role":"assistant","content":"done"},{"role":"user","content":"thanks"}`
	for api, id := range map[string]func(session, messages string) string{"messages": claude, "chat": chat, "responses": responses} {
		if id(`"a"`, first) == id(`"b"`, first) {
			t.Errorf("%s: two sessions with the same first message share a conversation", api)
		}
		if id(`"a"`, first) != id(`"a"`, later) {
			t.Errorf("%s: a later turn left its conversation", api)
		}
		if id(`null`, first) != id(`null`, later) {
			t.Errorf("%s: without a session, a later turn left its conversation", api)
		}
	}
}
