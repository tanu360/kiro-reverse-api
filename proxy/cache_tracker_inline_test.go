package proxy

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"
)

// claudeImageShapes are the shapes of an image block that the translator reads
// on /v1/messages, each carrying the base64 of a PNG.
var claudeImageShapes = map[string]func(data string) map[string]interface{}{
	"source.data": func(d string) map[string]interface{} { return cacheImageBlock("image/png", d) },
	"source.data data URL": func(d string) map[string]interface{} {
		return cacheImageBlock("image/png", openAIDataURL("image/png", d))
	},
	"source.url data URL": func(d string) map[string]interface{} {
		return map[string]interface{}{"type": "image", "source": map[string]interface{}{"type": "url", "url": openAIDataURL("image/png", d)}}
	},
	"image_url": func(d string) map[string]interface{} {
		return map[string]interface{}{"type": "image_url", "image_url": openAIDataURL("image/png", d)}
	},
	"image_url.url": func(d string) map[string]interface{} {
		return map[string]interface{}{"type": "image_url", "image_url": map[string]interface{}{"url": openAIDataURL("image/png", d)}}
	},
	"input_image": func(d string) map[string]interface{} {
		return map[string]interface{}{"type": "input_image", "image_url": openAIDataURL("image/png", d)}
	},
	"b64_json": func(d string) map[string]interface{} { return map[string]interface{}{"type": "image", "b64_json": d} },
	"image_base64": func(d string) map[string]interface{} {
		return map[string]interface{}{"type": "image", "image_base64": d}
	},
	"data URL": func(d string) map[string]interface{} {
		return map[string]interface{}{"type": "image", "data": openAIDataURL("image/png", d)}
	},
}

// contentBlockPlaces are where a content block sits: in a message's content, or
// in a tool result's.
var contentBlockPlaces = map[string]func(map[string]interface{}) map[string]interface{}{
	"message":     func(b map[string]interface{}) map[string]interface{} { return b },
	"tool result": func(b map[string]interface{}) map[string]interface{} { return toolResultWith(b) },
}

func withOneCharacterChanged(s string) string {
	mid := len(s) / 2
	flip := byte('A')
	if s[mid] == 'A' {
		flip = 'B'
	}
	return s[:mid] + string(flip) + s[mid+1:]
}

// Only an image block's source.data used to be left out of the profile's text:
// in the other shapes the translator reads, a screenshot still counted as its
// base64 text, and a data URL in source.data as 1600 tokens whatever its size.
func TestPromptCacheCountsEveryImageShapeAsTheRequestEstimateDoes(t *testing.T) {
	small, large := seededPNG(t, 300, 250, 1), seededPNG(t, 600, 400, 2)
	want := estimateImageDataTokens(large) - estimateImageDataTokens(small)
	for shapeName, shape := range claudeImageShapes {
		if img := extractImageFromClaudeBlock(shape(small)); img == nil || img.Source.Bytes != small {
			t.Fatalf("%s: the translator does not read the image", shapeName)
		}
		for place, wrap := range contentBlockPlaces {
			profile := lastBreakpoint(t, wrap(shape(large))).CumulativeTokens - lastBreakpoint(t, wrap(shape(small))).CumulativeTokens
			estimate := estimateClaudeValueTokens(wrap(shape(large))) - estimateClaudeValueTokens(wrap(shape(small)))
			if profile != want || estimate != want {
				t.Errorf("%s, %s: the larger image adds %d tokens to the profile and %d to the request estimate, want %d (the image estimate)",
					place, shapeName, profile, estimate, want)
			}
			for _, block := range flattenClaudeCacheBlocks(cachedBlockRequest(wrap(shape(small)))) {
				if strings.Contains(block.Canonical, small[len(small)/2:len(small)/2+64]) {
					t.Errorf("%s, %s: the fingerprint's text holds the image's base64", place, shapeName)
				}
			}
		}
	}
}

// The fingerprint follows what Kiro is sent: an image's format and bytes,
// whichever shape carried them.
func TestPromptCacheFingerprintsEveryImageShapeByTheImageItCarries(t *testing.T) {
	data := seededPNG(t, 300, 250, 1)
	changed := withOneCharacterChanged(data)
	for place, wrap := range contentBlockPlaces {
		want := lastBreakpoint(t, wrap(cacheImageBlock("image/png", data))).Fingerprint
		for shapeName, shape := range claudeImageShapes {
			if lastBreakpoint(t, wrap(shape(strings.Clone(data)))).Fingerprint != want {
				t.Errorf("%s, %s: the image fingerprints unlike the same image in source.data", place, shapeName)
			}
			if lastBreakpoint(t, wrap(shape(changed))).Fingerprint == want {
				t.Errorf("%s, %s: a changed image fingerprints the same", place, shapeName)
			}
		}
	}
}

// A tool's input and schema are JSON the model reads as text, so base64 in them
// stays text in the fingerprint and counts as the request estimate counts it.
func TestPromptCacheLeavesBase64InToolInputsAndSchemasAsText(t *testing.T) {
	request := func(data string) *ClaudeRequest {
		image := cacheImageBlock("image/png", data)
		req := cachedBlockRequest(map[string]interface{}{"type": "tool_use", "id": "toolu_01", "name": "upload", "input": map[string]interface{}{"attachment": image}})
		req.Tools = []ClaudeTool{{
			Name:        "upload",
			Description: "Upload an image.",
			InputSchema: map[string]interface{}{"type": "object", "examples": []interface{}{map[string]interface{}{"attachment": image}}},
		}}
		return req
	}
	small, large := seededPNG(t, 300, 250, 1), seededPNG(t, 600, 400, 2)

	held := 0
	for _, block := range flattenClaudeCacheBlocks(request(small)) {
		if strings.Contains(block.Canonical, small) {
			held++
		}
	}
	if held != 2 {
		t.Errorf("%d blocks hold the base64 as text, want 2: the tool and the tool_use", held)
	}

	profileTokens := func(req *ClaudeRequest) int {
		breakpoints := newPromptCacheTracker(time.Hour).BuildClaudeProfile(req, 0).Breakpoints
		return breakpoints[len(breakpoints)-1].CumulativeTokens
	}
	profile := profileTokens(request(large)) - profileTokens(request(small))
	estimate := estimateClaudeRequestInputTokens(request(large)) - estimateClaudeRequestInputTokens(request(small))
	// Each count rounds its blocks up on their own.
	if profile < estimate-2 || profile > estimate+2 {
		t.Errorf("the larger base64 adds %d tokens to the profile and %d to the request estimate", profile, estimate)
	}
}

// The profile's text marks where base64 was left out, so a block without base64
// never fingerprints like one whose base64 was left out.
func TestPromptCacheFingerprintMarksWhereBase64WasLeftOut(t *testing.T) {
	data := seededPDF(10<<10, 1)
	withData := func() map[string]interface{} { return cacheDocumentBlock("application/pdf", data) }
	withoutData := func() map[string]interface{} {
		return map[string]interface{}{"type": "document", "title": "report.pdf", "source": map[string]interface{}{"type": "base64", "media_type": "application/pdf"}}
	}
	if lastBreakpoint(t, toolResultWith(withData(), withoutData())).Fingerprint == lastBreakpoint(t, toolResultWith(withoutData(), withData())).Fingerprint {
		t.Error("which of two documents carried the base64 does not change the fingerprint")
	}

	// What stands in for base64 is not JSON, so no block a client sends writes the same text.
	for name, block := range map[string]map[string]interface{}{
		"image":                cacheImageBlock("image/png", seededPNG(t, 300, 250, 1)),
		"document":             withData(),
		"tool result document": toolResultWith(withData()),
	} {
		for _, b := range flattenClaudeCacheBlocks(cachedBlockRequest(block)) {
			if strings.Contains(b.Canonical, `"kind":"message"`) && json.Valid([]byte(b.Canonical)) {
				t.Errorf("%s: the fingerprint's text is JSON a client could send: %s", name, b.Canonical)
			}
		}
	}
	standIn := fmt.Sprintf("sha256:%x", sha256.Sum256([]byte(data)))
	if lastBreakpoint(t, withData()).Fingerprint == lastBreakpoint(t, cacheDocumentBlock("application/pdf", standIn)).Fingerprint {
		t.Error("a document whose base64 is the hash of another fingerprints like that other")
	}
}

// Claude Code moves its cache marker to the newest block every turn. The block
// that carried it the turn before comes again without it and still ends the
// prefix that turn cached.
func TestPromptCacheFingerprintStaysWhenTheMarkerMovesOn(t *testing.T) {
	image, document := seededPNG(t, 300, 250, 1), seededPDF(10<<10, 1)
	system := []interface{}{map[string]interface{}{"type": "text", "text": strings.Repeat("Stable system prompt. ", 300), "cache_control": ephemeralCacheControl()}}
	for name, block := range map[string]func() map[string]interface{}{
		"image":                func() map[string]interface{} { return cacheImageBlock("image/png", image) },
		"document":             func() map[string]interface{} { return cacheDocumentBlock("application/pdf", document) },
		"tool result image":    func() map[string]interface{} { return toolResultWith(cacheImageBlock("image/png", image)) },
		"tool result document": func() map[string]interface{} { return toolResultWith(cacheDocumentBlock("application/pdf", document)) },
	} {
		marked := block()
		marked["cache_control"] = ephemeralCacheControl()
		first := &ClaudeRequest{Model: "claude-sonnet-4.5", System: system, Messages: []ClaudeMessage{{Role: "user", Content: []interface{}{marked}}}}
		next := &ClaudeRequest{Model: "claude-sonnet-4.5", System: system, Messages: []ClaudeMessage{
			{Role: "user", Content: []interface{}{block()}},
			{Role: "assistant", Content: "Looked at it."},
			{Role: "user", Content: []interface{}{map[string]interface{}{"type": "text", "text": "Now the next one.", "cache_control": ephemeralCacheControl()}}},
		}}

		tracker := newPromptCacheTracker(time.Hour)
		firstProfile := tracker.BuildClaudeProfile(first, estimateClaudeRequestInputTokens(first))
		tracker.Update("acct-1", firstProfile)
		nextProfile := tracker.BuildClaudeProfile(next, estimateClaudeRequestInputTokens(next))
		cached := firstProfile.Breakpoints[len(firstProfile.Breakpoints)-1]
		found := false
		for _, breakpoint := range nextProfile.Breakpoints {
			found = found || breakpoint.Fingerprint == cached.Fingerprint && breakpoint.CumulativeTokens == cached.CumulativeTokens
		}
		if !found {
			t.Errorf("%s: the next turn has no breakpoint for the prefix the first cached", name)
		}
		if read := tracker.Compute("acct-1", nextProfile).CacheReadInputTokens; read < cached.CumulativeTokens*85/100 {
			t.Errorf("%s: the next turn reads %d cached tokens, want the %d the first wrote", name, read, cached.CumulativeTokens)
		}
	}
}

func openAIHistoryAttachments(imageData, docData string) KiroUserInputMessage {
	img := KiroImage{Format: "png"}
	img.Source.Bytes = imageData
	doc := KiroDocument{Format: "pdf", Name: "report"}
	doc.Source.Bytes = docData
	return KiroUserInputMessage{Content: "look", Images: []KiroImage{img}, Documents: []KiroDocument{doc}}
}

// A history message may carry images and documents together: each counts as
// the request estimate counts it, and each is fingerprinted in its place.
func TestOpenAICacheCountsAndFingerprintsHistoryImagesWithDocuments(t *testing.T) {
	smallImage, largeImage := seededPNG(t, 300, 250, 1), seededPNG(t, 600, 400, 2)
	smallDoc, largeDoc := seededPDF(10<<10, 1), seededPDF(40<<10, 2)

	got := openAIHistoryBreakpoint(t, openAIHistoryAttachments(largeImage, largeDoc)).CumulativeTokens -
		openAIHistoryBreakpoint(t, openAIHistoryAttachments(smallImage, smallDoc)).CumulativeTokens
	want := estimateImageDataTokens(largeImage) - estimateImageDataTokens(smallImage) + estimateApproxTokens(largeDoc) - estimateApproxTokens(smallDoc)
	if got != want {
		t.Errorf("the larger image and document add %d tokens, want %d", got, want)
	}

	same := openAIHistoryBreakpoint(t, openAIHistoryAttachments(smallImage, smallDoc)).Fingerprint
	cases := []struct {
		name  string
		msg   KiroUserInputMessage
		equal bool
	}{
		{"both sent again", openAIHistoryAttachments(strings.Clone(smallImage), strings.Clone(smallDoc)), true},
		{"image changed", openAIHistoryAttachments(withOneCharacterChanged(smallImage), smallDoc), false},
		{"document changed", openAIHistoryAttachments(smallImage, withOneCharacterChanged(smallDoc)), false},
		{"bytes swapped between them", openAIHistoryAttachments(smallDoc, smallImage), false},
	}
	for _, tc := range cases {
		if got := openAIHistoryBreakpoint(t, tc.msg).Fingerprint == same; got != tc.equal {
			t.Errorf("%s: fingerprint equal = %v, want %v", tc.name, got, tc.equal)
		}
	}
}

// openAIAttachmentsTurn is a Chat Completions conversation in which each earlier
// user turn attached a screenshot and a PDF.
func openAIAttachmentsTurn(images, docs []string) *OpenAIRequest {
	msgs := []OpenAIMessage{{Role: "system", Content: strings.Repeat("You are a coding agent working in the user's repository. ", 150)}}
	for i := range images {
		msgs = append(msgs,
			OpenAIMessage{Role: "user", Content: []interface{}{
				map[string]interface{}{"type": "text", "text": fmt.Sprintf("Check attachment %d.", i+1)},
				map[string]interface{}{"type": "image_url", "image_url": map[string]interface{}{"url": openAIDataURL("image/png", images[i])}},
				map[string]interface{}{"type": "file", "file": map[string]interface{}{"filename": "report.pdf", "file_data": "data:application/pdf;base64," + docs[i]}},
			}},
			OpenAIMessage{Role: "assistant", Content: "Checked, it looks fine."},
		)
	}
	msgs = append(msgs, OpenAIMessage{Role: "user", Content: openAICurrentTurn})
	return &OpenAIRequest{Model: "claude-sonnet-4.5", Messages: msgs}
}

// Each turn's history is the turn before's with one more exchange, so every
// breakpoint of the turn before comes back, and a changed attachment changes
// the breakpoints from its message on.
func TestOpenAICacheKeepsHistoryImagesAndDocumentsAcrossTurns(t *testing.T) {
	const turns = 3
	var images, docs []string
	for i := 0; i < turns; i++ {
		images = append(images, seededPNG(t, 300, 250, int64(i+1)))
		docs = append(docs, seededPDF(10<<10, int64(i+1)))
	}
	profileOf := func(req *OpenAIRequest) *promptCacheProfile {
		payload := OpenAIToKiro(req, false)
		images, documents := 0, 0
		for _, message := range payload.ConversationState.History {
			if user := message.UserInputMessage; user != nil {
				images, documents = images+len(user.Images), documents+len(user.Documents)
			}
		}
		if attached := (len(req.Messages) - 2) / 2; images != attached || documents != attached {
			t.Fatalf("the history carries %d images and %d documents, want %d of each", images, documents, attached)
		}
		return newPromptCacheTracker(time.Hour).BuildOpenAIProfile(payload, 1<<20)
	}

	for n := 2; n <= turns; n++ {
		before, after := profileOf(openAIAttachmentsTurn(images[:n-1], docs[:n-1])), profileOf(openAIAttachmentsTurn(images[:n], docs[:n]))
		if len(after.Breakpoints) <= len(before.Breakpoints) {
			t.Fatalf("turn %d has %d breakpoints, the turn before %d", n, len(after.Breakpoints), len(before.Breakpoints))
		}
		for i, breakpoint := range before.Breakpoints {
			if after.Breakpoints[i] != breakpoint {
				t.Errorf("turn %d: breakpoint %d is %+v, the turn before %+v", n, i, after.Breakpoints[i], breakpoint)
			}
		}
	}

	for name, changed := range map[string]*OpenAIRequest{
		"image":    openAIAttachmentsTurn(append([]string{withOneCharacterChanged(images[0])}, images[1:]...), docs),
		"document": openAIAttachmentsTurn(images, append([]string{withOneCharacterChanged(docs[0])}, docs[1:]...)),
	} {
		want, got := profileOf(openAIAttachmentsTurn(images, docs)).Breakpoints, profileOf(changed).Breakpoints
		if len(got) != len(want) {
			t.Fatalf("a changed first %s makes %d breakpoints, not %d", name, len(got), len(want))
		}
		// Every exchange that attached one adds two breakpoints: its user message and the reply.
		changedFrom := len(want) - 2*turns
		for i := range want {
			if equal := got[i] == want[i]; equal != (i < changedFrom) {
				t.Errorf("a changed first %s: breakpoint %d of %d equal = %v", name, i, len(want), equal)
			}
		}
	}
}
