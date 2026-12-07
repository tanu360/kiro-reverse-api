package proxy

import (
	"encoding/base64"
	"math/rand"
	"strings"
	"testing"
)

// seededPDF returns base64 bytes that pass for a PDF of about size bytes,
// distinct per seed.
func seededPDF(size int, seed int64) string {
	raw := make([]byte, size)
	rand.New(rand.NewSource(seed)).Read(raw)
	copy(raw, "%PDF-1.7\n")
	return base64.StdEncoding.EncodeToString(raw)
}

func cacheDocumentBlock(mediaType, data string) map[string]interface{} {
	return map[string]interface{}{"type": "document", "title": "report.pdf", "source": map[string]interface{}{"type": "base64", "media_type": mediaType, "data": data}}
}

// A document has no estimate of its own: the request estimate counts its JSON,
// base64 included, as text. The profile counts it the same way, so the cache
// usage tracks the request estimate.
func TestPromptCacheUsageWithDocumentsTracksTheRequestEstimate(t *testing.T) {
	const turns = 3
	var docs, texts []interface{}
	for i := 0; i < turns; i++ {
		docs = append(docs, cacheDocumentBlock("application/pdf", seededPDF(30<<10, int64(i+1))))
		texts = append(texts, map[string]interface{}{"type": "text", "text": "Report saved."})
	}
	var withDocs, withText []*ClaudeRequest
	for n := 1; n <= turns; n++ {
		withDocs = append(withDocs, claudeCodeScreenshotTurn(docs[:n]))
		withText = append(withText, claudeCodeScreenshotTurn(texts[:n]))
	}

	docUsage, textUsage := replayClaudeTurns(withDocs), replayClaudeTurns(withText)
	docTokens := 0
	for i := range docUsage {
		docTokens += estimateClaudeValueTokens(docs[i])
		d, x := docUsage[i], textUsage[i]
		t.Logf("turn %d: documents input=%d cache_creation=%d cache_read=%d (estimate %d); text input=%d cache_creation=%d cache_read=%d (estimate %d)",
			i+1, d.input, d.creation, d.read, d.total, x.input, x.creation, x.read, x.total)

		if i > 0 && d.read <= x.read {
			t.Errorf("turn %d: cache read %d does not cover the earlier documents (text only: %d)", i+1, d.read, x.read)
		}
		// Less the 15% of a turn that a cache hit leaves uncached.
		extra := (d.input + d.creation + d.read) - (x.input + x.creation + x.read)
		if extra < docTokens*8/10 || extra > docTokens*11/10 {
			t.Errorf("turn %d: documents add %d reported tokens, the request estimate %d", i+1, extra, docTokens)
		}
	}
}

func TestPromptCacheFingerprintsBase64SourcesByContent(t *testing.T) {
	data := seededPDF(30<<10, 1)
	mid := len(data) / 2
	flip := byte('A')
	if data[mid] == 'A' {
		flip = 'B'
	}
	changed := data[:mid] + string(flip) + data[mid+1:]

	for name, wrap := range map[string]func(map[string]interface{}) map[string]interface{}{
		"document":             func(b map[string]interface{}) map[string]interface{} { return b },
		"tool result document": func(b map[string]interface{}) map[string]interface{} { return toolResultWith(b) },
	} {
		same := lastBreakpoint(t, wrap(cacheDocumentBlock("application/pdf", data))).Fingerprint
		cases := []struct {
			name  string
			block map[string]interface{}
			equal bool
		}{
			{"same document sent again", cacheDocumentBlock("application/pdf", strings.Clone(data)), true},
			{"one character changed", cacheDocumentBlock("application/pdf", changed), false},
			{"other media type", cacheDocumentBlock("text/plain", data), false},
			{"other document", cacheDocumentBlock("application/pdf", seededPDF(30<<10, 2)), false},
		}
		for _, tc := range cases {
			if got := lastBreakpoint(t, wrap(tc.block)).Fingerprint == same; got != tc.equal {
				t.Errorf("%s, %s: fingerprint equal = %v, want %v", name, tc.name, got, tc.equal)
			}
		}
	}

	// Any block whose source is base64, not only documents and images.
	audio := func(data string) map[string]interface{} {
		return map[string]interface{}{"type": "audio", "source": map[string]interface{}{"type": "base64", "media_type": "audio/wav", "data": data}}
	}
	if lastBreakpoint(t, audio(data)).Fingerprint != lastBreakpoint(t, audio(strings.Clone(data))).Fingerprint {
		t.Error("the same base64 source fingerprints differently")
	}
	if lastBreakpoint(t, audio(data)).Fingerprint == lastBreakpoint(t, audio(changed)).Fingerprint {
		t.Error("a changed base64 source fingerprints the same")
	}

	// A URL source is short and stays part of the text.
	byURL := func(url string) map[string]interface{} {
		return map[string]interface{}{"type": "image", "source": map[string]interface{}{"type": "url", "url": url}}
	}
	if lastBreakpoint(t, byURL("https://example.com/a.png")).Fingerprint == lastBreakpoint(t, byURL("https://example.com/b.png")).Fingerprint {
		t.Error("two image URLs fingerprint the same")
	}
}

func TestPromptCacheCountsDocumentsAsTheRequestEstimate(t *testing.T) {
	smallData, largeData := seededPDF(10<<10, 1), seededPDF(40<<10, 2)
	for name, wrap := range map[string]func(map[string]interface{}) map[string]interface{}{
		"document":             func(b map[string]interface{}) map[string]interface{} { return b },
		"tool result document": func(b map[string]interface{}) map[string]interface{} { return toolResultWith(b) },
	} {
		small, large := cacheDocumentBlock("application/pdf", smallData), cacheDocumentBlock("application/pdf", largeData)
		smallTokens := lastBreakpoint(t, wrap(small)).CumulativeTokens
		largeTokens := lastBreakpoint(t, wrap(large)).CumulativeTokens
		want := estimateClaudeValueTokens(large) - estimateClaudeValueTokens(small)
		if got := largeTokens - smallTokens; got != want {
			t.Errorf("%s: the larger document adds %d tokens, the request estimate %d", name, got, want)
		}
	}
}
