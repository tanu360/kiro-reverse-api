package proxy

import (
	"testing"
	"time"
)

// A system prompt is a string or an array of text blocks, as the Messages API takes it. Any
// other shape was dropped by the translator and the cache profile without a word, yet counted
// in the input estimate.
func TestClaudeSystemShapeIsNamed(t *testing.T) {
	text := map[string]interface{}{"type": "text", "text": "Be brief."}
	cases := []struct {
		system interface{}
		want   string
	}{
		{text, "system must be a string or an array of text blocks, not an object"},
		{5.0, "system must be a string or an array of text blocks, not a number"},
		{[]interface{}{"Be brief."}, "system.0 must be an object, not a string"},
		{[]interface{}{text, true}, "system.1 must be an object, not a boolean"},
	}
	for _, c := range cases {
		req := &ClaudeRequest{MaxTokens: 16, System: c.system, Messages: []ClaudeMessage{{Role: "user", Content: "hi"}}}
		if got := validateClaudeRequestShape(req); got != c.want {
			t.Errorf("messages: system %v: got %q, want %q", c.system, got, c.want)
		}
		if got := validateClaudeCountTokensShape(req); got != c.want {
			t.Errorf("count_tokens: system %v: got %q, want %q", c.system, got, c.want)
		}
	}
	for _, ok := range []interface{}{nil, "Be brief.", []interface{}{text}} {
		req := &ClaudeRequest{MaxTokens: 16, System: ok, Messages: []ClaudeMessage{{Role: "user", Content: "hi"}}}
		if got := validateClaudeRequestShape(req); got != "" {
			t.Errorf("system %v refused: %q", ok, got)
		}
	}
}

// claudeTurnEndingWith is claudeCodeTextTurn(2) with one more user message holding block.
func claudeTurnEndingWith(block map[string]interface{}) *ClaudeRequest {
	req := claudeCodeTextTurn(2)
	req.Messages = append(req.Messages,
		ClaudeMessage{Role: "assistant", Content: []interface{}{map[string]interface{}{"type": "text", "text": "Done."}}},
		ClaudeMessage{Role: "user", Content: []interface{}{block}},
	)
	return req
}

// Only the system prompt's billing header drifts per request and is left out of the
// fingerprints. A message block that starts like one is what the user sent, and Kiro gets it:
// it is hashed and keeps its cache_control and message end. It used to be skipped, so a marker
// on it set no breakpoint.
func TestPromptCacheHashesABillingHeaderOnlyInTheSystemPrompt(t *testing.T) {
	lastFingerprint := func(req *ClaudeRequest) ([32]byte, int, int) {
		estimate := estimateClaudeRequestInputTokens(req)
		profile := newPromptCacheTracker(time.Hour).BuildClaudeProfile(req, estimate)
		last := profile.Breakpoints[len(profile.Breakpoints)-1]
		return last.Fingerprint, last.CumulativeTokens, estimate
	}

	other := claudeCodeTextTurn(2)
	other.System.([]interface{})[0] = map[string]interface{}{"type": "text", "text": "x-anthropic-billing-header: cc_version=2.1.88.1; cc_entrypoint=cli; cch=00aa;"}
	before, _, _ := lastFingerprint(claudeCodeTextTurn(2))
	after, _, _ := lastFingerprint(other)
	if before != after {
		t.Errorf("a new system billing header changed the fingerprint")
	}

	message := func(text string) *ClaudeRequest {
		return claudeTurnEndingWith(map[string]interface{}{"type": "text", "text": text, "cache_control": ephemeralCacheControl()})
	}
	first, cumulative, estimate := lastFingerprint(message("x-anthropic-billing-header: cch=1111; what does this line mean?"))
	second, _, _ := lastFingerprint(message("x-anthropic-billing-header: cch=2222; what does this line mean?"))
	if cumulative != estimate {
		t.Errorf("a marked message block that starts like a billing header ends at %d tokens, want the estimate %d", cumulative, estimate)
	}
	if first == second {
		t.Errorf("message blocks that start like a billing header and differ share a fingerprint")
	}
}
