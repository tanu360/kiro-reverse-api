package proxy

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"
)

func openAIDataURL(mediaType, data string) string {
	return "data:" + mediaType + ";base64," + data
}

const openAICurrentTurn = "Here is the build log, find the failing step:\n"

// openAIChatTurn is a Chat Completions conversation in which each earlier user
// turn attached one of parts, ending with a long current message.
func openAIChatTurn(parts []interface{}) *OpenAIRequest {
	msgs := []OpenAIMessage{{Role: "system", Content: strings.Repeat("You are a coding agent working in the user's repository. ", 150)}}
	for i, part := range parts {
		msgs = append(msgs,
			OpenAIMessage{Role: "user", Content: []interface{}{map[string]interface{}{"type": "text", "text": fmt.Sprintf("Check attachment %d.", i+1)}, part}},
			OpenAIMessage{Role: "assistant", Content: "Checked, it looks fine."},
		)
	}
	msgs = append(msgs, OpenAIMessage{Role: "user", Content: openAICurrentTurn + strings.Repeat("step ok: compile package\n", 300)})
	return &OpenAIRequest{Model: "claude-sonnet-4.5", Messages: msgs}
}

// openAIResponsesTurn is openAIChatTurn as Responses input with input_image parts.
func openAIResponsesTurn(t *testing.T, images []string) *OpenAIRequest {
	t.Helper()
	input := []interface{}{map[string]interface{}{"type": "message", "role": "system", "content": strings.Repeat("You are a coding agent working in the user's repository. ", 150)}}
	for i, url := range images {
		input = append(input,
			map[string]interface{}{"type": "message", "role": "user", "content": []interface{}{
				map[string]interface{}{"type": "input_text", "text": fmt.Sprintf("Check attachment %d.", i+1)},
				map[string]interface{}{"type": "input_image", "image_url": url},
			}},
			map[string]interface{}{"type": "message", "role": "assistant", "content": []interface{}{map[string]interface{}{"type": "output_text", "text": "Checked, it looks fine."}}},
		)
	}
	input = append(input, map[string]interface{}{"type": "message", "role": "user", "content": openAICurrentTurn + strings.Repeat("step ok: compile package\n", 300)})
	raw, _ := json.Marshal(input)
	prepared, msg := prepareResponsesRequest(&OpenAIResponsesRequest{Model: "claude-sonnet-4.5", Input: raw}, nil)
	if msg != "" {
		t.Fatal(msg)
	}
	return &prepared.OpenAIRequest
}

type reportedOpenAIUsage struct {
	cached, written, total, current int
}

// replayOpenAITurns sends each turn through the prompt cache the way the
// handlers do, taking the request estimate as the input Kiro counted.
func replayOpenAITurns(turns []*OpenAIRequest) []reportedOpenAIUsage {
	tracker := newPromptCacheTracker(time.Hour)
	var out []reportedOpenAIUsage
	for _, req := range turns {
		total := estimateOpenAIRequestInputTokens(req)
		details := resolveOpenAICacheUsage(tracker, "acct-1", OpenAIToKiro(req, false), total)
		u := reportedOpenAIUsage{total: total, current: estimateOpenAIContentTokens(req.Messages[len(req.Messages)-1].Content)}
		if details != nil {
			u.cached, u.written = details.CachedTokens, details.CacheWriteTokens
		}
		out = append(out, u)
	}
	return out
}

// History screenshots used to count as their base64 text, so every breakpoint
// after one was clipped to the whole prompt: the first turn reported the current
// message as cache written, and later turns 85% of the prompt as cached.
func TestOpenAICacheUsageWithHistoryScreenshotsMatchesTheirTokens(t *testing.T) {
	const turns = 3
	var shots []string
	for i := 0; i < turns; i++ {
		shots = append(shots, seededPNG(t, 600, 400, int64(i+1)))
	}
	chatParts := func(attach func(i int) interface{}) [][]interface{} {
		var out [][]interface{}
		for n := 1; n <= turns; n++ {
			var parts []interface{}
			for i := 0; i < n; i++ {
				parts = append(parts, attach(i))
			}
			out = append(out, parts)
		}
		return out
	}
	var chatShots, chatText, responsesShots []*OpenAIRequest
	for n, parts := range chatParts(func(i int) interface{} {
		return map[string]interface{}{"type": "image_url", "image_url": map[string]interface{}{"url": openAIDataURL("image/png", shots[i])}}
	}) {
		chatShots = append(chatShots, openAIChatTurn(parts))
		var urls []string
		for i := 0; i <= n; i++ {
			urls = append(urls, openAIDataURL("image/png", shots[i]))
		}
		responsesShots = append(responsesShots, openAIResponsesTurn(t, urls))
	}
	for _, parts := range chatParts(func(int) interface{} { return map[string]interface{}{"type": "text", "text": " Screenshot saved."} }) {
		chatText = append(chatText, openAIChatTurn(parts))
	}

	textUsage := replayOpenAITurns(chatText)
	for name, turnsWithShots := range map[string][]*OpenAIRequest{"chat image_url": chatShots, "responses input_image": responsesShots} {
		shotUsage := replayOpenAITurns(turnsWithShots)
		shotTokens := 0
		for i := range shotUsage {
			shotTokens += estimateImageDataTokens(shots[i])
			s, x := shotUsage[i], textUsage[i]
			t.Logf("%s turn %d: screenshots cached=%d written=%d (estimate %d, current message %d); text cached=%d written=%d (estimate %d)",
				name, i+1, s.cached, s.written, s.total, s.current, x.cached, x.written, x.total)

			// The profile counts the history's JSON keys too, but far less than the current message.
			if s.cached+s.written > s.total-s.current/2 {
				t.Errorf("%s turn %d: %d cached and written tokens include the %d-token current message of a %d-token prompt", name, i+1, s.cached+s.written, s.current, s.total)
			}
			if i > 0 && s.cached <= x.cached {
				t.Errorf("%s turn %d: cached %d does not cover the earlier screenshots (text only: %d)", name, i+1, s.cached, x.cached)
			}
			// Less the 15% of a turn that a cache hit leaves uncached.
			extra := (s.cached + s.written) - (x.cached + x.written)
			if extra < shotTokens*8/10 || extra > shotTokens*11/10 {
				t.Errorf("%s turn %d: screenshots add %d cached and written tokens, want about %d", name, i+1, extra, shotTokens)
			}
		}
	}
}

// openAIHistoryBreakpoint is the last breakpoint of a payload whose history
// holds message after a long stable prefix.
func openAIHistoryBreakpoint(t *testing.T, message KiroUserInputMessage) promptCacheBreakpoint {
	t.Helper()
	payload := estimatedOpenAIPayload("current turn")
	message.ModelID, message.Origin = "claude-sonnet-4.5", "AI_EDITOR"
	payload.ConversationState.History = append(payload.ConversationState.History, KiroHistoryMessage{UserInputMessage: &message})
	profile := newPromptCacheTracker(time.Hour).BuildOpenAIProfile(payload, 1<<20)
	if profile == nil {
		t.Fatal("no cache profile")
	}
	return profile.Breakpoints[len(profile.Breakpoints)-1]
}

func TestOpenAICacheFingerprintsHistoryImagesAndDocumentsByContent(t *testing.T) {
	data := seededPNG(t, 300, 250, 1)
	mid := len(data) / 2
	flip := byte('A')
	if data[mid] == 'A' {
		flip = 'B'
	}
	changed := data[:mid] + string(flip) + data[mid+1:]
	image := func(format, data string) KiroUserInputMessage {
		img := KiroImage{Format: format}
		img.Source.Bytes = data
		return KiroUserInputMessage{Content: "look", Images: []KiroImage{img}}
	}
	document := func(format, data string) KiroUserInputMessage {
		doc := KiroDocument{Format: format, Name: "report"}
		doc.Source.Bytes = data
		return KiroUserInputMessage{Content: "read", Documents: []KiroDocument{doc}}
	}

	for name, build := range map[string]func(format, data string) KiroUserInputMessage{"image": image, "document": document} {
		same := openAIHistoryBreakpoint(t, build("png", data)).Fingerprint
		cases := []struct {
			name  string
			msg   KiroUserInputMessage
			equal bool
		}{
			{"same bytes sent again", build("png", strings.Clone(data)), true},
			{"one character changed", build("png", changed), false},
			{"other format", build("jpeg", data), false},
			{"other bytes", build("png", seededPNG(t, 300, 250, 2)), false},
		}
		for _, tc := range cases {
			if got := openAIHistoryBreakpoint(t, tc.msg).Fingerprint == same; got != tc.equal {
				t.Errorf("%s, %s: fingerprint equal = %v, want %v", name, tc.name, got, tc.equal)
			}
		}
	}

	two := image("png", data)
	two.Images = append(two.Images, image("png", changed).Images...)
	swapped := image("png", changed)
	swapped.Images = append(swapped.Images, image("png", data).Images...)
	if openAIHistoryBreakpoint(t, two).Fingerprint == openAIHistoryBreakpoint(t, swapped).Fingerprint {
		t.Error("two images in swapped order fingerprint the same")
	}
}

func TestOpenAICacheCountsHistoryImagesWithTheImageEstimate(t *testing.T) {
	small, large := seededPNG(t, 300, 250, 1), seededPNG(t, 600, 400, 2)
	at := func(data string) int {
		img := KiroImage{Format: "png"}
		img.Source.Bytes = data
		return openAIHistoryBreakpoint(t, KiroUserInputMessage{Content: "look", Images: []KiroImage{img}}).CumulativeTokens
	}
	if got, want := at(large)-at(small), estimateImageDataTokens(large)-estimateImageDataTokens(small); got != want {
		t.Errorf("the larger image adds %d tokens, want %d (the image estimate)", got, want)
	}
}
