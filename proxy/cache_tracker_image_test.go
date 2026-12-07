package proxy

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"image"
	"image/png"
	"math/rand"
	"strings"
	"testing"
	"time"
)

// seededPNG returns a base64 PNG of random pixels, distinct per seed and large,
// as screenshots are.
func seededPNG(t testing.TB, w, h int, seed int64) string {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	rand.New(rand.NewSource(seed)).Read(img.Pix)
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return base64.StdEncoding.EncodeToString(buf.Bytes())
}

func cacheImageBlock(mediaType, data string) map[string]interface{} {
	return map[string]interface{}{"type": "image", "source": map[string]interface{}{"type": "base64", "media_type": mediaType, "data": data}}
}

func ephemeralCacheControl() map[string]interface{} {
	return map[string]interface{}{"type": "ephemeral"}
}

// claudeCodeScreenshotTurn is the request Claude Code sends after len(results)
// screenshot tool calls: the system prompt and the newest block carry cache
// markers, and every earlier tool result is sent again. The system prompt alone
// is over the 1024 tokens a cache prefix needs.
func claudeCodeScreenshotTurn(results []interface{}) *ClaudeRequest {
	system := strings.Repeat("You are Claude Code, an interactive CLI tool that helps users with software engineering tasks. ", 60)
	msgs := []ClaudeMessage{{Role: "user", Content: []interface{}{map[string]interface{}{"type": "text", "text": "Open the settings page and check that the layout is not broken on a narrow window."}}}}
	for i, result := range results {
		id := fmt.Sprintf("toolu_%02d", i)
		msgs = append(msgs,
			ClaudeMessage{Role: "assistant", Content: []interface{}{
				map[string]interface{}{"type": "text", "text": "I'll take a screenshot to check the current state."},
				map[string]interface{}{"type": "tool_use", "id": id, "name": "screenshot", "input": map[string]interface{}{"window": "settings"}},
			}},
			ClaudeMessage{Role: "user", Content: []interface{}{
				map[string]interface{}{"type": "tool_result", "tool_use_id": id, "content": []interface{}{result}},
			}},
		)
	}
	last := msgs[len(msgs)-1].Content.([]interface{})
	last[len(last)-1].(map[string]interface{})["cache_control"] = ephemeralCacheControl()
	return &ClaudeRequest{
		Model: "claude-sonnet-4.5",
		System: []interface{}{
			map[string]interface{}{"type": "text", "text": "x-anthropic-billing-header: cc_version=2.1.87.1; cch=aaaa;"},
			map[string]interface{}{"type": "text", "text": system, "cache_control": ephemeralCacheControl()},
		},
		Tools: []ClaudeTool{{
			Name:        "screenshot",
			Description: "Capture a screenshot of a window.",
			InputSchema: map[string]interface{}{"type": "object", "properties": map[string]interface{}{"window": map[string]interface{}{"type": "string"}}},
		}},
		Messages: msgs,
	}
}

type reportedClaudeUsage struct {
	input, creation, read, total int
}

// replayClaudeTurns sends each turn through the prompt cache the way the
// handler does and returns the usage each response reports, taking the request
// estimate as the input Kiro counted.
func replayClaudeTurns(turns []*ClaudeRequest) []reportedClaudeUsage {
	tracker := newPromptCacheTracker(time.Hour)
	var out []reportedClaudeUsage
	for _, req := range turns {
		total := estimateClaudeRequestInputTokens(req)
		profile := tracker.BuildClaudeProfile(req, total)
		usage := tracker.Compute("acct-1", profile)
		tracker.Update("acct-1", profile)
		m := buildClaudeUsageMap(total, 0, usage, true)
		out = append(out, reportedClaudeUsage{
			input:    m["input_tokens"].(int),
			creation: m["cache_creation_input_tokens"].(int),
			read:     m["cache_read_input_tokens"].(int),
			total:    total,
		})
	}
	return out
}

// A screenshot used to be counted as its base64 text: one 600x400 screenshot
// reported ~360k cache_creation_input_tokens for a ~1.3k-token request.
func TestPromptCacheUsageWithScreenshotsMatchesTheirTokens(t *testing.T) {
	const turns = 4
	var shots, texts []interface{}
	for i := 0; i < turns; i++ {
		shots = append(shots, cacheImageBlock("image/png", seededPNG(t, 600, 400, int64(i+1))))
		texts = append(texts, map[string]interface{}{"type": "text", "text": "Screenshot saved."})
	}
	var withShots, withText []*ClaudeRequest
	for n := 1; n <= turns; n++ {
		withShots = append(withShots, claudeCodeScreenshotTurn(shots[:n]))
		withText = append(withText, claudeCodeScreenshotTurn(texts[:n]))
	}

	shotUsage, textUsage := replayClaudeTurns(withShots), replayClaudeTurns(withText)
	shotTokens := 0
	for i := range shotUsage {
		shotTokens += estimateClaudeImageTokens(shots[i].(map[string]interface{}))
		s, x := shotUsage[i], textUsage[i]
		t.Logf("turn %d: screenshots input=%d cache_creation=%d cache_read=%d (estimate %d); text input=%d cache_creation=%d cache_read=%d (estimate %d)",
			i+1, s.input, s.creation, s.read, s.total, x.input, x.creation, x.read, x.total)

		if i > 0 && (s.read == 0 || x.read == 0) {
			t.Errorf("turn %d: no cache read for the prefix sent the turn before", i+1)
		}
		// The screenshots add their own tokens to what the same turn reports with text in
		// their place, less the 15% of a turn that a cache hit leaves uncached.
		extra := (s.input + s.creation + s.read) - (x.input + x.creation + x.read)
		if extra < shotTokens*8/10 || extra > shotTokens*11/10 {
			t.Errorf("turn %d: screenshots add %d reported tokens, want about %d", i+1, extra, shotTokens)
		}
		if i > 0 && s.read <= x.read {
			t.Errorf("turn %d: cache read %d does not cover the earlier screenshots (text only: %d)", i+1, s.read, x.read)
		}
	}
}

// cachedBlockRequest is a request whose message carries block, marked for
// caching, after a cached system prompt.
func cachedBlockRequest(block map[string]interface{}) *ClaudeRequest {
	block["cache_control"] = ephemeralCacheControl()
	return &ClaudeRequest{
		Model:    "claude-sonnet-4.5",
		System:   []interface{}{map[string]interface{}{"type": "text", "text": strings.Repeat("Stable system prompt. ", 300), "cache_control": ephemeralCacheControl()}},
		Messages: []ClaudeMessage{{Role: "user", Content: []interface{}{block}}},
	}
}

// lastBreakpoint builds the profile of cachedBlockRequest(block).
func lastBreakpoint(t *testing.T, block map[string]interface{}) promptCacheBreakpoint {
	t.Helper()
	profile := newPromptCacheTracker(time.Hour).BuildClaudeProfile(cachedBlockRequest(block), 0)
	if profile == nil {
		t.Fatal("no cache profile")
	}
	return profile.Breakpoints[len(profile.Breakpoints)-1]
}

func toolResultWith(content ...interface{}) map[string]interface{} {
	return map[string]interface{}{"type": "tool_result", "tool_use_id": "toolu_01", "content": content}
}

func TestPromptCacheFingerprintsImagesByContent(t *testing.T) {
	data := seededPNG(t, 300, 250, 1)
	// The same length and media type with one character changed is another image.
	mid := len(data) / 2
	flip := byte('A')
	if data[mid] == 'A' {
		flip = 'B'
	}
	changed := data[:mid] + string(flip) + data[mid+1:]

	same := lastBreakpoint(t, cacheImageBlock("image/png", data)).Fingerprint
	cases := []struct {
		name  string
		block map[string]interface{}
		equal bool
	}{
		{"same image sent again", cacheImageBlock("image/png", strings.Clone(data)), true},
		{"one character changed", cacheImageBlock("image/png", changed), false},
		{"other media type", cacheImageBlock("image/jpeg", data), false},
		{"other image", cacheImageBlock("image/png", seededPNG(t, 300, 250, 2)), false},
		{"same image in a tool result", toolResultWith(cacheImageBlock("image/png", data)), false},
	}
	for _, tc := range cases {
		if got := lastBreakpoint(t, tc.block).Fingerprint == same; got != tc.equal {
			t.Errorf("%s: fingerprint equal = %v, want %v", tc.name, got, tc.equal)
		}
	}

	inResult := lastBreakpoint(t, toolResultWith(cacheImageBlock("image/png", data))).Fingerprint
	if lastBreakpoint(t, toolResultWith(cacheImageBlock("image/png", strings.Clone(data)))).Fingerprint != inResult {
		t.Error("the same tool result image fingerprints differently")
	}
	if lastBreakpoint(t, toolResultWith(cacheImageBlock("image/png", changed))).Fingerprint == inResult {
		t.Error("a changed tool result image fingerprints the same")
	}
	two := lastBreakpoint(t, toolResultWith(cacheImageBlock("image/png", data), cacheImageBlock("image/png", changed))).Fingerprint
	swapped := lastBreakpoint(t, toolResultWith(cacheImageBlock("image/png", changed), cacheImageBlock("image/png", data))).Fingerprint
	if two == swapped {
		t.Error("two images in swapped order fingerprint the same")
	}
}

func TestPromptCacheCountsImagesWithTheImageEstimate(t *testing.T) {
	small, large := seededPNG(t, 300, 250, 1), seededPNG(t, 600, 400, 2)
	want := estimateImageDataTokens(large) - estimateImageDataTokens(small)
	if want <= 0 {
		t.Fatalf("test images estimate %d and %d tokens", estimateImageDataTokens(small), estimateImageDataTokens(large))
	}
	for name, wrap := range map[string]func(map[string]interface{}) map[string]interface{}{
		"image block":       func(b map[string]interface{}) map[string]interface{} { return b },
		"tool result image": func(b map[string]interface{}) map[string]interface{} { return toolResultWith(b) },
	} {
		smallTokens := lastBreakpoint(t, wrap(cacheImageBlock("image/png", small))).CumulativeTokens
		largeTokens := lastBreakpoint(t, wrap(cacheImageBlock("image/png", large))).CumulativeTokens
		if got := largeTokens - smallTokens; got != want {
			t.Errorf("%s: the larger image adds %d tokens, want %d (the image estimate)", name, got, want)
		}
		textOnly := lastBreakpoint(t, wrap(map[string]interface{}{"type": "text", "text": ""})).CumulativeTokens
		if extra := smallTokens - textOnly; extra != estimateImageDataTokens(small) {
			t.Errorf("%s: the image counts %d tokens, want %d", name, extra, estimateImageDataTokens(small))
		}
	}
}
