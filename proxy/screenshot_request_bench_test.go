package proxy

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/png"
	"math/rand"
	"sync"
	"testing"
)

// benchScreenshot is a 2880x1800 Retina screenshot as a PNG: flat panels, rows of
// text-like noise and a photo, about 3.5 MB of base64.
var benchScreenshot = sync.OnceValue(func() string {
	const w, h = 2880, 1800
	rng := rand.New(rand.NewSource(1))
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			i := img.PixOffset(x, y)
			img.Pix[i], img.Pix[i+1], img.Pix[i+2], img.Pix[i+3] = uint8(30+x*80/w), uint8(40+y*60/h), uint8(90+(x+y)*40/(w+h)), 255
			switch {
			case x >= 1400 && x < 1960 && y >= 200 && y < 560:
				img.Pix[i], img.Pix[i+1], img.Pix[i+2] = uint8(rng.Intn(256)), uint8(rng.Intn(256)), uint8(rng.Intn(256))
			case (y/14)%2 == 0 && rng.Intn(9) == 0:
				v := uint8(rng.Intn(60))
				img.Pix[i], img.Pix[i+1], img.Pix[i+2] = v, v, v
			}
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		panic(err)
	}
	return base64.StdEncoding.EncodeToString(buf.Bytes())
})

// BenchmarkClaudeScreenshotRequest prepares a Claude Code request that resends
// ten screenshots, step by step.
func BenchmarkClaudeScreenshotRequest(b *testing.B) {
	var results []interface{}
	for i := 0; i < 10; i++ {
		results = append(results, cacheImageBlock("image/png", benchScreenshot()))
	}
	req := claudeCodeScreenshotTurn(results)
	req.MaxTokens = 4096
	if msg := validateClaudeRequestShape(req); msg != "" {
		b.Fatal(msg)
	}
	total := estimateClaudeRequestInputTokens(req)
	tracker := newPromptCacheTracker(0)

	b.Run("validate", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			validateClaudeRequestShape(req)
		}
	})
	b.Run("estimate", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			estimateClaudeRequestInputTokens(req)
		}
	})
	b.Run("profile", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			tracker.BuildClaudeProfile(req, total)
		}
	})
}

// BenchmarkClaudeDocumentProfile builds the cache profile of a Claude Code
// request that resends five 1 MB PDFs.
func BenchmarkClaudeDocumentProfile(b *testing.B) {
	var results []interface{}
	for i := 0; i < 5; i++ {
		results = append(results, cacheDocumentBlock("application/pdf", seededPDF(1<<20, int64(i+1))))
	}
	req := claudeCodeScreenshotTurn(results)
	total := estimateClaudeRequestInputTokens(req)
	tracker := newPromptCacheTracker(0)
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		tracker.BuildClaudeProfile(req, total)
	}
}

// BenchmarkOpenAIScreenshotProfile builds the cache profile of a Chat
// Completions request whose history holds ten screenshots.
func BenchmarkOpenAIScreenshotProfile(b *testing.B) {
	var parts []interface{}
	for i := 0; i < 10; i++ {
		parts = append(parts, map[string]interface{}{"type": "image_url", "image_url": map[string]interface{}{"url": openAIDataURL("image/png", benchScreenshot())}})
	}
	req := openAIChatTurn(parts)
	payload := OpenAIToKiro(req, false)
	total := estimateOpenAIRequestInputTokens(req, false)
	tracker := newPromptCacheTracker(0)
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		tracker.BuildOpenAIProfile(payload, total)
	}
}

func BenchmarkParseDataURLScreenshot(b *testing.B) {
	url := openAIDataURL("image/png", benchScreenshot())
	b.ReportAllocs()
	b.SetBytes(int64(len(url)))
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if parseDataURL(url) == nil {
			b.Fatal("rejected")
		}
	}
}

func BenchmarkParseBase64Screenshot(b *testing.B) {
	data := benchScreenshot()
	b.ReportAllocs()
	b.SetBytes(int64(len(data)))
	for i := 0; i < b.N; i++ {
		if parseBase64Image(data, "png") == nil {
			b.Fatal("rejected")
		}
	}
}
