package proxy

import (
	"encoding/json"
	"net/http"
	"testing"
)

// withWebSearchTool is a cacheTurnBody that declares the native web_search tool.
func withWebSearchTool(t *testing.T, body []byte) []byte {
	t.Helper()
	var req map[string]interface{}
	if err := json.Unmarshal(body, &req); err != nil {
		t.Fatal(err)
	}
	req["tools"] = []interface{}{map[string]interface{}{"type": "web_search_20250305", "name": "web_search"}}
	out, err := json.Marshal(req)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

// A Messages request that declares web_search runs the search loop even when the model never
// searches, as Claude Code's turns do. The loop reported no cache split and never recorded the
// prompt, so those turns never cached. It now reports the split the plain path reports,
// computed against Kiro's count of the first round, and records the prompt for the account
// that answered.
func TestClaudeWebSearchLoopReportsAndRecordsTheCacheSplit(t *testing.T) {
	for _, stream := range []bool{false, true} {
		var context int
		h := newAttemptChainHandler(t, 1, func(w http.ResponseWriter, r *http.Request) { answerWithKiroCount(t, w, context) })
		ids := pinPickOrder(t)
		h.promptCache.Update(ids[0], cacheTurnProfile(t, h, withWebSearchTool(t, cacheTurnBody(t, 1, stream, true))))
		body := withWebSearchTool(t, cacheTurnBody(t, 2, stream, true))
		profile := cacheTurnProfile(t, h, body)
		_, estimate := kiroInputFor(t, body, 0)
		context = estimate + 4100
		kiroInput, _ := kiroInputFor(t, body, context)
		expected := h.promptCache.Compute(ids[0], profile.withTotal(kiroInput))
		split := expected.CacheReadInputTokens + expected.CacheCreationInputTokens
		if expected.CacheReadInputTokens == 0 {
			t.Fatalf("stream=%v: the seeded turn reads nothing: %+v", stream, expected)
		}

		rec, keyID := postClaudeMessagesWithKey(t, h, body)

		if rec.Code != http.StatusOK {
			t.Fatalf("stream=%v: status=%d body=%s", stream, rec.Code, rec.Body.String())
		}
		usage := map[string]interface{}{}
		if stream {
			start, delta := claudeStreamUsages(t, rec.Body.String())
			requireSameUsage(t, start, delta, claudeCacheUsageKeys)
			usage = delta
		} else {
			var resp struct {
				Usage map[string]interface{} `json:"usage"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
				t.Fatal(err)
			}
			usage = resp.Usage
		}
		if got := usageInt(t, usage, "cache_read_input_tokens"); got != expected.CacheReadInputTokens {
			t.Fatalf("stream=%v: cache_read_input_tokens = %d, want %d (usage %v)", stream, got, expected.CacheReadInputTokens, usage)
		}
		requireReportedPrompt(t, usage, split, kiroInput, keyID)
		if !trackerHoldsPrompt(h, ids[0], profile) {
			t.Fatalf("stream=%v: the account that answered did not record the prompt", stream)
		}
	}
}

// Claude Code's search sub-request is answered from the search alone: no model reads its
// prompt, so it reports no cache split and the tracker learns nothing.
func TestClaudeDirectWebSearchCachesNothing(t *testing.T) {
	h := newStreamTestHandler(t, func(http.ResponseWriter, *http.Request) {
		t.Error("direct web search must not call the model")
	})
	stubMCPWebSearch(t, http.StatusOK, mcpOneResult)

	msg := decodeClaudeMessage(t, postClaudeMessages(t, h, `{"model":"claude-sonnet-4.5","max_tokens":64,
		"system":[{"type":"text","text":"You are an assistant for performing a web search tool use","cache_control":{"type":"ephemeral"}}],
		"tools":[{"type":"web_search_20250305","name":"web_search"}],
		"messages":[{"role":"user","content":[{"type":"text","text":"Perform a web search for the query: go release","cache_control":{"type":"ephemeral"}}]}]}`))

	usage, _ := msg["usage"].(map[string]interface{})
	if usageInt(t, usage, "cache_read_input_tokens")+usageInt(t, usage, "cache_creation_input_tokens") != 0 || usageInt(t, usage, "input_tokens") < 1 {
		t.Fatalf("usage = %v, want the prompt uncached", usage)
	}
	h.promptCache.mu.Lock()
	defer h.promptCache.mu.Unlock()
	if len(h.promptCache.entriesByAccount) != 0 {
		t.Fatalf("tracker holds %d accounts after a direct search, want none", len(h.promptCache.entriesByAccount))
	}
}
