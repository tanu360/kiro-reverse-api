package proxy

import (
	"encoding/json"
	"fmt"
	"net/http"
	"reflect"
	"strings"
	"sync"
	"testing"

	"kiro-proxy/config"
)

// cacheTurnBody is turn n (1-based) of a conversation sent the way Claude Code sends it:
// a cached system prompt and cache_control on the last block of the last message only.
// cached=false drops every cache_control marker.
func cacheTurnBody(t *testing.T, n int, stream, cached bool) []byte {
	t.Helper()
	block := func(text string, marked bool) map[string]interface{} {
		b := map[string]interface{}{"type": "text", "text": text}
		if marked && cached {
			b["cache_control"] = map[string]interface{}{"type": "ephemeral"}
		}
		return b
	}
	var messages []interface{}
	for i := 1; i <= n; i++ {
		last := i == n
		messages = append(messages, map[string]interface{}{"role": "user", "content": []interface{}{
			block(fmt.Sprintf("question %d %s", i, strings.Repeat("detail ", 300)), last),
		}})
		if !last {
			messages = append(messages, map[string]interface{}{"role": "assistant", "content": []interface{}{
				block(fmt.Sprintf("answer %d %s", i, strings.Repeat("reply ", 300)), false),
			}})
		}
	}
	body, err := json.Marshal(map[string]interface{}{
		"model":      "claude-sonnet-4.5",
		"max_tokens": 1000,
		"stream":     stream,
		"system":     []interface{}{block(strings.Repeat("You are a coding agent with tools. ", 600), true)},
		"messages":   messages,
	})
	if err != nil {
		t.Fatalf("marshal request: %v", err)
	}
	return body
}

// cacheTurnProfile is the prompt-cache profile the handler builds for body.
func cacheTurnProfile(t *testing.T, h *Handler, body []byte) *promptCacheProfile {
	t.Helper()
	var req ClaudeRequest
	if err := json.Unmarshal(body, &req); err != nil {
		t.Fatalf("decode request: %v", err)
	}
	profile := h.promptCache.BuildClaudeProfile(&req, estimateClaudeRequestInputTokens(&req))
	if profile == nil {
		t.Fatal("request has no cache profile")
	}
	return profile
}

// trackerHoldsPrompt reports whether the tracker remembers profile's whole prompt for accountID.
func trackerHoldsPrompt(h *Handler, accountID string, profile *promptCacheProfile) bool {
	h.promptCache.mu.Lock()
	defer h.promptCache.mu.Unlock()
	_, ok := h.promptCache.entriesByAccount[accountID][profile.Breakpoints[len(profile.Breakpoints)-1].Fingerprint]
	return ok
}

func enabledAccountIDs(t *testing.T) []string {
	t.Helper()
	var ids []string
	for _, account := range config.GetEnabledAccounts() {
		ids = append(ids, account.ID)
	}
	if len(ids) != 2 {
		t.Fatalf("expected two accounts, got %v", ids)
	}
	return ids
}

// accountCalls records the account behind each upstream call, in order.
type accountCalls struct {
	mu       sync.Mutex
	accounts []string
}

// add records r's account and returns it with the first account seen and the call's number.
func (c *accountCalls) add(r *http.Request) (account, first string, n int) {
	account = strings.TrimPrefix(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "), "token-")
	c.mu.Lock()
	defer c.mu.Unlock()
	c.accounts = append(c.accounts, account)
	return account, c.accounts[0], len(c.accounts)
}

func (c *accountCalls) list() []string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]string(nil), c.accounts...)
}

// throttleAfterOpen accepts the request (HTTP 200) and then fails it before any content.
func throttleAfterOpen(t *testing.T, w http.ResponseWriter) {
	writeFrames(w, awsEventStreamFrameWithHeaders(t, map[string]string{
		":message-type":   "exception",
		":exception-type": "ThrottlingException",
	}, map[string]interface{}{"message": "Too many requests"}))
}

func answerOK(t *testing.T, w http.ResponseWriter) {
	writeFrames(w, awsEventStreamFrame(t, "assistantResponseEvent", map[string]interface{}{"content": "ok"}), meteringFrame(t))
}

// claudeStreamUsages returns the usage of the stream's message_start and message_delta.
func claudeStreamUsages(t *testing.T, body string) (start, delta map[string]interface{}) {
	t.Helper()
	for _, line := range strings.Split(body, "\n") {
		data, ok := strings.CutPrefix(line, "data: ")
		if !ok {
			continue
		}
		var event map[string]interface{}
		if json.Unmarshal([]byte(data), &event) != nil {
			continue
		}
		switch event["type"] {
		case "message_start":
			start = event["message"].(map[string]interface{})["usage"].(map[string]interface{})
		case "message_delta":
			delta = event["usage"].(map[string]interface{})
		}
	}
	if start == nil || delta == nil {
		t.Fatalf("stream lacks message_start or message_delta usage:\n%s", body)
	}
	return start, delta
}

// claudePromptUsageKeys are the usage fields that describe the prompt, so message_delta
// must repeat message_start's values: Claude Code keeps message_start's value for any of
// them the delta reports as 0.
var claudePromptUsageKeys = []string{"input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens", "cache_creation"}

func requireSamePromptUsage(t *testing.T, start, delta map[string]interface{}) {
	t.Helper()
	for _, key := range claudePromptUsageKeys {
		if !reflect.DeepEqual(start[key], delta[key]) {
			t.Fatalf("message_delta %s = %v, message_start said %v\nstart=%v\ndelta=%v", key, delta[key], start[key], start, delta)
		}
	}
}

func usageInt(t *testing.T, usage map[string]interface{}, key string) int {
	t.Helper()
	value, ok := usage[key].(float64)
	if !ok {
		t.Fatalf("usage %s = %#v, want a number (usage=%v)", key, usage[key], usage)
	}
	return int(value)
}

// requireCacheSplit checks the split a seeded account (a read of the earlier turn) or a
// fresh one (a write of the whole prefix) reports.
func requireCacheSplit(t *testing.T, usage map[string]interface{}, seeded bool) {
	t.Helper()
	read, write := usageInt(t, usage, "cache_read_input_tokens"), usageInt(t, usage, "cache_creation_input_tokens")
	if seeded && (read == 0 || write != 0) {
		t.Fatalf("seeded account split = read %d write %d, want a read and no write", read, write)
	}
	if !seeded && (read != 0 || write == 0) {
		t.Fatalf("fresh account split = read %d write %d, want a write and no read", read, write)
	}
}

func TestClaudeStreamFailoverAfterOpenKeepsMessageStartUsage(t *testing.T) {
	calls := &accountCalls{}
	h := newAttemptChainHandler(t, 1, func(w http.ResponseWriter, r *http.Request) {
		if account, first, _ := calls.add(r); account == first {
			throttleAfterOpen(t, w)
			return
		}
		answerOK(t, w)
	})
	//! Only one account has the earlier turn cached, so the two accounts' splits differ whichever is picked first.
	seeded := enabledAccountIDs(t)[0]
	h.promptCache.Update(seeded, cacheTurnProfile(t, h, cacheTurnBody(t, 1, true, true)))
	body := cacheTurnBody(t, 2, true, true)
	profile := cacheTurnProfile(t, h, body)

	rec := postClaudeMessages(t, h, string(body))

	got := calls.list()
	failed, served := got[0], got[len(got)-1]
	if rec.Code != http.StatusOK || failed == served {
		t.Fatalf("status=%d calls=%v body=%s", rec.Code, got, rec.Body.String())
	}
	start, delta := claudeStreamUsages(t, rec.Body.String())
	requireCacheSplit(t, start, failed == seeded)
	requireSamePromptUsage(t, start, delta)

	//! The tracker learns the prompt for the account that answered, never for the one that failed.
	if !trackerHoldsPrompt(h, served, profile) {
		t.Fatalf("tracker did not record the prompt for the serving account %s", served)
	}
	if trackerHoldsPrompt(h, failed, profile) {
		t.Fatalf("tracker recorded the prompt for the failed account %s", failed)
	}
	//! The request log stores the split the client was told.
	logged := getObserveStore().RecentRequests(1)
	if len(logged) != 1 || logged[0].AccountID != served ||
		logged[0].CacheRead != usageInt(t, start, "cache_read_input_tokens") ||
		logged[0].CacheWrite != usageInt(t, start, "cache_creation_input_tokens") {
		t.Fatalf("logged request = %#v, want account %s with the message_start split %v", logged, served, start)
	}
}

func TestClaudeStreamFailoverBeforeOpenReportsServingAccountUsage(t *testing.T) {
	calls := &accountCalls{}
	h := newAttemptChainHandler(t, 1, func(w http.ResponseWriter, r *http.Request) {
		if account, first, _ := calls.add(r); account == first {
			http.Error(w, `{"message":"Too many requests"}`, http.StatusTooManyRequests)
			return
		}
		answerOK(t, w)
	})
	seeded := enabledAccountIDs(t)[0]
	h.promptCache.Update(seeded, cacheTurnProfile(t, h, cacheTurnBody(t, 1, true, true)))

	rec := postClaudeMessages(t, h, string(cacheTurnBody(t, 2, true, true)))

	got := calls.list()
	served := got[len(got)-1]
	if rec.Code != http.StatusOK || got[0] == served {
		t.Fatalf("status=%d calls=%v body=%s", rec.Code, got, rec.Body.String())
	}
	start, delta := claudeStreamUsages(t, rec.Body.String())
	requireCacheSplit(t, start, served == seeded)
	requireSamePromptUsage(t, start, delta)
}

func TestClaudeStreamSameAccountRetryKeepsUsage(t *testing.T) {
	calls := &accountCalls{}
	h := newAttemptChainHandler(t, 2, func(w http.ResponseWriter, r *http.Request) {
		//! Failing every stream attempt of the first try makes the handler retry the account itself.
		if _, _, n := calls.add(r); n <= maxStreamAttemptsPerEndpoint {
			throttleAfterOpen(t, w)
			return
		}
		answerOK(t, w)
	})
	for _, id := range enabledAccountIDs(t) {
		h.promptCache.Update(id, cacheTurnProfile(t, h, cacheTurnBody(t, 1, true, true)))
	}

	rec := postClaudeMessages(t, h, string(cacheTurnBody(t, 2, true, true)))

	got := calls.list()
	if rec.Code != http.StatusOK || len(got) != maxStreamAttemptsPerEndpoint+1 {
		t.Fatalf("status=%d calls=%v body=%s", rec.Code, got, rec.Body.String())
	}
	for _, account := range got {
		if account != got[0] {
			t.Fatalf("expected every call on one account, got %v", got)
		}
	}
	start, delta := claudeStreamUsages(t, rec.Body.String())
	requireCacheSplit(t, start, true)
	requireSamePromptUsage(t, start, delta)
}

func TestClaudeStreamWithoutCacheControlHasNoCacheUsage(t *testing.T) {
	calls := &accountCalls{}
	h := newAttemptChainHandler(t, 1, func(w http.ResponseWriter, r *http.Request) {
		if account, first, _ := calls.add(r); account == first {
			throttleAfterOpen(t, w)
			return
		}
		answerOK(t, w)
	})

	rec := postClaudeMessages(t, h, string(cacheTurnBody(t, 2, true, false)))

	if got := calls.list(); rec.Code != http.StatusOK || got[0] == got[len(got)-1] {
		t.Fatalf("status=%d calls=%v body=%s", rec.Code, got, rec.Body.String())
	}
	start, delta := claudeStreamUsages(t, rec.Body.String())
	for _, usage := range []map[string]interface{}{start, delta} {
		for _, key := range []string{"cache_creation_input_tokens", "cache_read_input_tokens", "cache_creation"} {
			if _, ok := usage[key]; ok {
				t.Fatalf("usage without cache_control has %s: %v", key, usage)
			}
		}
	}
	if usageInt(t, start, "input_tokens") == 0 {
		t.Fatalf("message_start input_tokens = 0: %v", start)
	}
	requireSamePromptUsage(t, start, delta)
}

func TestClaudeNonStreamFailoverReportsServingAccountUsage(t *testing.T) {
	calls := &accountCalls{}
	h := newAttemptChainHandler(t, 1, func(w http.ResponseWriter, r *http.Request) {
		if account, first, _ := calls.add(r); account == first {
			throttleAfterOpen(t, w)
			return
		}
		answerOK(t, w)
	})
	seeded := enabledAccountIDs(t)[0]
	h.promptCache.Update(seeded, cacheTurnProfile(t, h, cacheTurnBody(t, 1, true, true)))

	rec := postClaudeMessages(t, h, string(cacheTurnBody(t, 2, false, true)))

	got := calls.list()
	served := got[len(got)-1]
	if rec.Code != http.StatusOK || got[0] == served {
		t.Fatalf("status=%d calls=%v body=%s", rec.Code, got, rec.Body.String())
	}
	var resp struct {
		Usage map[string]interface{} `json:"usage"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode response: %v\n%s", err, rec.Body.String())
	}
	//! The non-stream body leaves a zero cache field out.
	for _, key := range []string{"cache_creation_input_tokens", "cache_read_input_tokens"} {
		if _, ok := resp.Usage[key]; !ok {
			resp.Usage[key] = float64(0)
		}
	}
	requireCacheSplit(t, resp.Usage, served == seeded)
}

func TestClaudeStreamSingleAccountUsageMatchesMessageStart(t *testing.T) {
	calls := &accountCalls{}
	h := newAttemptChainHandler(t, 1, func(w http.ResponseWriter, r *http.Request) {
		calls.add(r)
		answerOK(t, w)
	})
	for _, id := range enabledAccountIDs(t) {
		h.promptCache.Update(id, cacheTurnProfile(t, h, cacheTurnBody(t, 1, true, true)))
	}
	body := cacheTurnBody(t, 2, true, true)

	rec := postClaudeMessages(t, h, string(body))

	got := calls.list()
	if rec.Code != http.StatusOK || len(got) != 1 {
		t.Fatalf("status=%d calls=%v body=%s", rec.Code, got, rec.Body.String())
	}
	start, delta := claudeStreamUsages(t, rec.Body.String())
	requireCacheSplit(t, start, true)
	if usageInt(t, start, "input_tokens") == 0 {
		t.Fatalf("message_start input_tokens = 0: %v", start)
	}
	requireSamePromptUsage(t, start, delta)
	if !trackerHoldsPrompt(h, got[0], cacheTurnProfile(t, h, body)) {
		t.Fatalf("tracker did not record the prompt for %s", got[0])
	}
	logged := getObserveStore().RecentRequests(1)
	if len(logged) != 1 || logged[0].CacheRead != usageInt(t, start, "cache_read_input_tokens") ||
		logged[0].CacheWrite != usageInt(t, start, "cache_creation_input_tokens") {
		t.Fatalf("logged request = %#v, want the message_start split %v", logged, start)
	}
}
