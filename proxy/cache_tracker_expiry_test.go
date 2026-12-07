package proxy

import (
	"net/http"
	"testing"
	"time"
)

// expireSoon moves every entry the tracker holds for accountID to expire at when, and
// returns how many there are.
func expireSoon(h *Handler, accountID string, when time.Time) int {
	h.promptCache.mu.Lock()
	defer h.promptCache.mu.Unlock()
	entries := h.promptCache.entriesByAccount[accountID]
	for fingerprint, entry := range entries {
		entry.ExpiresAt = when
		entries[fingerprint] = entry
	}
	return len(entries)
}

// entriesExpiringAt counts accountID's entries and those that still expire at when.
func entriesExpiringAt(h *Handler, accountID string, when time.Time) (all, unmoved int) {
	h.promptCache.mu.Lock()
	defer h.promptCache.mu.Unlock()
	for _, entry := range h.promptCache.entriesByAccount[accountID] {
		all++
		if entry.ExpiresAt.Equal(when) {
			unmoved++
		}
	}
	return all, unmoved
}

// Compute only reads the cache. Update, after a response, refreshes what the prompt reused,
// so an attempt that fails leaves the cache as it was.
func TestPromptCacheComputeLeavesExpiryToUpdate(t *testing.T) {
	h := &Handler{promptCache: newPromptCacheTracker(time.Hour)}
	profile := minimumTestProfile("claude-sonnet-4.5", 6000, 2000, 5000)
	h.promptCache.Update("acct-1", profile)
	soon := time.Now().Add(30 * time.Second)
	expireSoon(h, "acct-1", soon)

	if got := h.promptCache.Compute("acct-1", profile); got.CacheReadInputTokens == 0 {
		t.Fatalf("usage = %+v, want a read", got)
	}
	if all, unmoved := entriesExpiringAt(h, "acct-1", soon); unmoved != all {
		t.Fatalf("Compute moved the expiry of %d of %d entries", all-unmoved, all)
	}
	h.promptCache.Update("acct-1", profile)
	if _, unmoved := entriesExpiringAt(h, "acct-1", soon); unmoved != 0 {
		t.Fatalf("Update left %d entries to expire", unmoved)
	}
}

// An account whose attempt fails over keeps its cache as it was, stream or not: no entry
// refreshed, none added. The account that answers records the prompt.
func TestClaudeFailedAttemptLeavesItsAccountsCacheAsItWas(t *testing.T) {
	for _, stream := range []bool{true, false} {
		calls := &accountCalls{}
		h := newAttemptChainHandler(t, 1, func(w http.ResponseWriter, r *http.Request) {
			if account, first, _ := calls.add(r); account == first {
				throttleAfterOpen(t, w)
				return
			}
			answerOK(t, w)
		})
		ids := pinPickOrder(t)
		failed, served := ids[0], ids[1]
		h.promptCache.Update(failed, cacheTurnProfile(t, h, cacheTurnBody(t, 1, stream, true)))
		soon := time.Now().Add(30 * time.Second)
		seeded := expireSoon(h, failed, soon)
		body := cacheTurnBody(t, 2, stream, true)

		rec := postClaudeMessages(t, h, string(body))

		if got := calls.list(); rec.Code != http.StatusOK || got[0] != failed || got[len(got)-1] != served {
			t.Fatalf("stream=%v: status=%d calls=%v body=%s", stream, rec.Code, got, rec.Body.String())
		}
		if all, unmoved := entriesExpiringAt(h, failed, soon); all != seeded || unmoved != seeded {
			t.Errorf("stream=%v: the failed account holds %d entries, %d unmoved; want its %d as they were", stream, all, unmoved, seeded)
		}
		if !trackerHoldsPrompt(h, served, cacheTurnProfile(t, h, body)) {
			t.Errorf("stream=%v: the account that answered did not record the prompt", stream)
		}
	}
}
