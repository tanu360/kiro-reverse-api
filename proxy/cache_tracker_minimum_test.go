package proxy

import (
	"net/http"
	"testing"
	"time"
)

func minimumTestProfile(model string, total int, cumulative ...int) *promptCacheProfile {
	profile := &promptCacheProfile{Model: model, TotalInputTokens: total}
	for i, tokens := range cumulative {
		profile.Breakpoints = append(profile.Breakpoints, promptCacheBreakpoint{Fingerprint: [32]byte{byte(i + 1)}, CumulativeTokens: tokens, TTL: defaultPromptCacheTTL})
	}
	return profile
}

// Compute reports a prefix written exactly when Update stores it: a prefix of the model's
// cache minimum or more. One of exactly the minimum used to be reported as not written, the
// one uncached token taking it under the minimum, yet stored and read on the next turn.
func TestPromptCacheWritesAPrefixOfExactlyTheMinimum(t *testing.T) {
	for _, model := range []string{"claude-sonnet-4.5", "claude-opus-4.5"} {
		minTokens := minCacheableTokensForModel(model)
		for _, tc := range []struct {
			name    string
			prefix  int
			written int
			read    int
		}{
			{"exactly the minimum", minTokens, minTokens - 1, minTokens},
			{"one token under it", minTokens - 1, 0, 0},
		} {
			tracker := newPromptCacheTracker(time.Hour)
			first := minimumTestProfile(model, tc.prefix, tc.prefix)
			written := tracker.Compute("acct-1", first)
			tracker.Update("acct-1", first)
			next := minimumTestProfile(model, 3*minTokens, tc.prefix, 3*minTokens)
			next.Breakpoints[0].Fingerprint = first.Breakpoints[0].Fingerprint
			read := tracker.Compute("acct-1", next)
			if written.CacheCreationInputTokens != tc.written || written.CacheReadInputTokens != 0 || read.CacheReadInputTokens != tc.read {
				t.Errorf("%s, %s: first turn wrote %d, next turn read %d; want %d written and %d read",
					model, tc.name, written.CacheCreationInputTokens, read.CacheReadInputTokens, tc.written, tc.read)
			}
		}
	}
}

// A stream whose marked prompt is under the cache minimum reports an empty split, and
// input_tokens is the whole prompt: the estimate in message_start, Kiro's count after.
func TestClaudeStreamUnderTheCacheMinimumReportsAnEmptySplit(t *testing.T) {
	body := []byte(`{"model":"claude-sonnet-4.5","max_tokens":100,"stream":true,"system":[{"type":"text","text":"Be brief.","cache_control":{"type":"ephemeral"}}],"messages":[{"role":"user","content":[{"type":"text","text":"Say ok.","cache_control":{"type":"ephemeral"}}]}]}`)
	kiroInput, estimate := kiroInputFor(t, body, 4200)
	h := newAttemptChainHandler(t, 1, func(w http.ResponseWriter, r *http.Request) { answerWithKiroCount(t, w, 4200) })
	if profile := cacheTurnProfile(t, h, body); profile.Breakpoints[len(profile.Breakpoints)-1].CumulativeTokens >= defaultMinCacheableTokens {
		t.Fatalf("test prompt is not under the cache minimum: %+v", profile)
	}

	rec, keyID := postClaudeMessagesWithKey(t, h, body)

	start, delta := claudeStreamUsages(t, rec.Body.String())
	requireSameUsage(t, start, delta, claudeCacheUsageKeys)
	if usageInt(t, start, "cache_read_input_tokens")+usageInt(t, start, "cache_creation_input_tokens") != 0 ||
		usageInt(t, start, "input_tokens") != estimate || usageInt(t, delta, "input_tokens") != kiroInput {
		t.Fatalf("usage start=%v delta=%v, want no split, the estimate %d, then Kiro's %d", start, delta, estimate, kiroInput)
	}
	requireReportedPrompt(t, delta, 0, kiroInput, keyID)
}

// A prompt counted as 0 tokens has nothing to cache, and never a negative count.
func TestPromptCacheUsageOfAnEmptyPromptIsZero(t *testing.T) {
	tracker := newPromptCacheTracker(time.Hour)
	profile := minimumTestProfile("claude-sonnet-4.5", 0, 2000)
	if got := tracker.Compute("acct-1", profile); got != (promptCacheUsage{}) {
		t.Errorf("fresh account usage = %+v, want none", got)
	}
	tracker.Update("acct-1", profile)
	if got := tracker.Compute("acct-1", profile); got != (promptCacheUsage{}) {
		t.Errorf("seeded account usage = %+v, want none", got)
	}
}
