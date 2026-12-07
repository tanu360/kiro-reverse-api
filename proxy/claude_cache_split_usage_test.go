package proxy

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"kiro-proxy/config"
)

// answerWithKiroCount answers "ok" with a contextUsageEvent that reads back as contextTokens
// of the model's window: Kiro's count of the prompt and the answer.
func answerWithKiroCount(t *testing.T, w http.ResponseWriter, contextTokens int) {
	percent := (float64(contextTokens) + 0.5) * 100 / float64(getContextWindowSize("claude-sonnet-4.5"))
	writeFrames(w,
		awsEventStreamFrame(t, "assistantResponseEvent", map[string]interface{}{"content": "ok"}),
		awsEventStreamFrame(t, "contextUsageEvent", map[string]interface{}{"contextUsagePercentage": percent}),
		meteringFrame(t))
}

// postClaudeMessagesWithKey sends body with an API key the proxy requires and returns the
// key's ID.
func postClaudeMessagesWithKey(t *testing.T, h *Handler, body []byte) (*httptest.ResponseRecorder, string) {
	t.Helper()
	requireKey := true
	if err := config.UpdateSettingsPatch(&requireKey, ""); err != nil {
		t.Fatal(err)
	}
	key, err := config.AddApiKey(config.ApiKeyEntry{Name: "split", Key: "sk-cache-split", Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/v1/messages", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer sk-cache-split")
	h.ServeHTTP(rec, req)
	return rec, key.ID
}

// kiroInputFor is the input Kiro's context count of contextTokens comes to for the turns
// below, whose answer is "ok".
func kiroInputFor(t *testing.T, body []byte, contextTokens int) (kiroInput, estimate int) {
	t.Helper()
	var req ClaudeRequest
	if err := json.Unmarshal(body, &req); err != nil {
		t.Fatal(err)
	}
	estimate = estimateClaudeRequestInputTokens(&req)
	return inputFromContextTokens(contextTokens, estimateClaudeOutputTokens("ok", "", nil), estimate), estimate
}

// kiroCountCases are Kiro's context counts against a turn's cache split and estimate: below
// the split, equal to it, and above the estimate by Kiro's own system prompt.
var kiroCountCases = []struct {
	name  string
	count func(split, estimate int) int
}{
	{"Kiro counts less than the split", func(split, _ int) int { return split - 300 }},
	{"Kiro counts the split", func(split, _ int) int { return split }},
	{"Kiro counts more than the split", func(_, estimate int) int { return estimate + 4100 }},
}

// requireReportedPrompt checks the prompt a client counts from usage, whose cache split is
// split: input_tokens of at least 1 on top of the split, adding up to Kiro's input or, when
// the split already covers it, to the split and 1. The request log and the API key count the
// same prompt.
func requireReportedPrompt(t *testing.T, usage map[string]interface{}, split, kiroInput int, keyID string) {
	t.Helper()
	input := usageInt(t, usage, "input_tokens")
	//! A non-streamed body leaves a zero cache field out.
	reported := 0
	for _, key := range []string{"cache_creation_input_tokens", "cache_read_input_tokens"} {
		if _, ok := usage[key]; ok {
			reported += usageInt(t, usage, key)
		}
	}
	if reported != split {
		t.Fatalf("cache_creation_input_tokens and cache_read_input_tokens add up to %d, want the %d-token split (usage=%v)", reported, split, usage)
	}
	want := max(kiroInput, split+1)
	if input < 1 || input+split != want {
		t.Fatalf("input_tokens %d on a %d-token split, want %d in all for Kiro's %d (usage=%v)", input, split, want, kiroInput, usage)
	}
	logged := getObserveStore().RecentRequests(1)
	if len(logged) != 1 || logged[0].InTokens != want || logged[0].CacheRead+logged[0].CacheWrite != split {
		t.Fatalf("logged request = %#v, want %d input tokens with the %d-token split", logged, want, split)
	}
	if entry := config.GetApiKeyEntry(keyID); entry == nil || entry.TokensUsed != int64(want+logged[0].OutTokens) {
		t.Fatalf("API key usage = %+v, want %d tokens", entry, want+logged[0].OutTokens)
	}
}

// Claude Code keeps message_start's input_tokens for a message_delta that reports 0
// (`o.input_tokens>0?o.input_tokens:e.input_tokens`). When Kiro counted no more than the
// split message_start sent, message_delta reported 0 and the client counted message_start's
// uncached estimate on top of the split.
func TestClaudeStreamInputTokensStayAboveZeroWhateverKiroCounts(t *testing.T) {
	for _, flow := range []struct {
		name string
		// failover fails the first account after message_start; seedFirst caches the earlier
		// turn for the first account only, which answers or fails.
		failover, seedFirst bool
	}{
		{"single account", false, true},
		{"seeded account fails over to a fresh one", true, true},
		{"fresh account fails over to a seeded one", true, false},
	} {
		for _, kiro := range kiroCountCases {
			t.Run(flow.name+", "+kiro.name, func(t *testing.T) {
				var context int
				calls := &accountCalls{}
				h := newAttemptChainHandler(t, 1, func(w http.ResponseWriter, r *http.Request) {
					if account, first, _ := calls.add(r); flow.failover && account == first {
						throttleAfterOpen(t, w)
						return
					}
					answerWithKiroCount(t, w, context)
				})
				ids := pinPickOrder(t)
				seeded := ids[1]
				if flow.seedFirst {
					seeded = ids[0]
				}
				h.promptCache.Update(seeded, cacheTurnProfile(t, h, cacheTurnBody(t, 1, true, true)))
				body := cacheTurnBody(t, 2, true, true)
				//! The first account's split goes out in message_start, and a failover keeps it.
				expected := h.promptCache.Compute(ids[0], cacheTurnProfile(t, h, body))
				split := expected.CacheReadInputTokens + expected.CacheCreationInputTokens
				_, estimate := kiroInputFor(t, body, 0)
				context = kiro.count(split, estimate)
				kiroInput, _ := kiroInputFor(t, body, context)

				rec, keyID := postClaudeMessagesWithKey(t, h, body)

				if got := calls.list(); rec.Code != http.StatusOK || (len(got) > 1) != flow.failover {
					t.Fatalf("status=%d calls=%v body=%s", rec.Code, got, rec.Body.String())
				}
				start, delta := claudeStreamUsages(t, rec.Body.String())
				requireSameUsage(t, start, delta, claudeCacheUsageKeys)
				if got := usageInt(t, start, "cache_read_input_tokens") + usageInt(t, start, "cache_creation_input_tokens"); got != split {
					t.Fatalf("message_start split = %d, want %d", got, split)
				}
				t.Logf("estimate %d, split %d, Kiro's input %d: message_start input %d, message_delta input %d",
					estimate, split, kiroInput, usageInt(t, start, "input_tokens"), usageInt(t, delta, "input_tokens"))
				if usageInt(t, start, "input_tokens") < 1 {
					t.Fatalf("message_start input_tokens = 0: %v", start)
				}
				requireReportedPrompt(t, delta, split, kiroInput, keyID)
			})
		}
	}
}

// A response without a message_start has Kiro's count before it reports usage, so its split
// is computed against that count, as the OpenAI handlers compute theirs: input_tokens and the
// split add up to Kiro's input, at least 1 uncached. Computed against the estimate, a split
// above Kiro's count reported more prompt than Kiro counted. The log and the API key count
// the same prompt.
func TestClaudeNonStreamSplitAddsUpToKiroInput(t *testing.T) {
	for _, kiro := range kiroCountCases {
		t.Run(kiro.name, func(t *testing.T) {
			var context int
			h := newAttemptChainHandler(t, 1, func(w http.ResponseWriter, r *http.Request) { answerWithKiroCount(t, w, context) })
			ids := pinPickOrder(t)
			h.promptCache.Update(ids[0], cacheTurnProfile(t, h, cacheTurnBody(t, 1, false, true)))
			body := cacheTurnBody(t, 2, false, true)
			estimated := h.promptCache.Compute(ids[0], cacheTurnProfile(t, h, body))
			_, estimate := kiroInputFor(t, body, 0)
			context = kiro.count(estimated.CacheReadInputTokens+estimated.CacheCreationInputTokens, estimate)
			kiroInput, _ := kiroInputFor(t, body, context)
			expected := h.promptCache.Compute(ids[0], cacheTurnProfile(t, h, body).withTotal(kiroInput))
			split := expected.CacheReadInputTokens + expected.CacheCreationInputTokens

			rec, keyID := postClaudeMessagesWithKey(t, h, body)

			var resp struct {
				Usage map[string]interface{} `json:"usage"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &resp); rec.Code != http.StatusOK || err != nil {
				t.Fatalf("status=%d err=%v body=%s", rec.Code, err, rec.Body.String())
			}
			t.Logf("estimate %d, Kiro's input %d: split %d against the estimate, %d against Kiro's input; usage %v",
				estimate, kiroInput, estimated.CacheReadInputTokens+estimated.CacheCreationInputTokens, split, resp.Usage)
			if got := usageInt(t, resp.Usage, "cache_read_input_tokens"); got != expected.CacheReadInputTokens || split >= kiroInput {
				t.Fatalf("cache_read_input_tokens = %d, want %d of a %d-token split under Kiro's %d", got, expected.CacheReadInputTokens, split, kiroInput)
			}
			requireReportedPrompt(t, resp.Usage, split, kiroInput, keyID)
		})
	}
}

// Without cache_control there is no split, and input_tokens is Kiro's input, as before.
func TestClaudeStreamWithoutCacheControlReportsKiroInput(t *testing.T) {
	body := cacheTurnBody(t, 2, true, false)
	_, estimate := kiroInputFor(t, body, 0)
	for name, context := range map[string]int{"Kiro counts less than the estimate": estimate - 300, "Kiro counts more than the estimate": estimate + 4100} {
		t.Run(name, func(t *testing.T) {
			h := newAttemptChainHandler(t, 1, func(w http.ResponseWriter, r *http.Request) { answerWithKiroCount(t, w, context) })
			kiroInput, _ := kiroInputFor(t, body, context)

			rec, keyID := postClaudeMessagesWithKey(t, h, body)

			start, delta := claudeStreamUsages(t, rec.Body.String())
			if _, ok := delta["cache_read_input_tokens"]; ok {
				t.Fatalf("usage without cache_control has a split: %v", delta)
			}
			if usageInt(t, start, "input_tokens") != estimate || usageInt(t, delta, "input_tokens") != kiroInput {
				t.Fatalf("input_tokens start %d delta %d, want the estimate %d and Kiro's %d",
					usageInt(t, start, "input_tokens"), usageInt(t, delta, "input_tokens"), estimate, kiroInput)
			}
			logged := getObserveStore().RecentRequests(1)
			if len(logged) != 1 || logged[0].InTokens != kiroInput {
				t.Fatalf("logged request = %#v, want Kiro's %d input tokens", logged, kiroInput)
			}
			if entry := config.GetApiKeyEntry(keyID); entry == nil || entry.TokensUsed != int64(kiroInput+logged[0].OutTokens) {
				t.Fatalf("API key usage = %+v, want %d tokens", entry, kiroInput+logged[0].OutTokens)
			}
		})
	}
}
