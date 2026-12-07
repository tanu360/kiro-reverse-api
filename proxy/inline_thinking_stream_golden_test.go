package proxy

import (
	"crypto/sha256"
	"encoding/hex"
	"flag"
	"fmt"
	"io"
	"kiro-proxy/config"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"testing"
	"unicode/utf8"
)

var updateInlineThinkingGolden = flag.Bool("update-inline-thinking-golden", false, "rewrite testdata/inline_thinking_stream_golden.txt from the current output")

const inlineThinkingGoldenPath = "testdata/inline_thinking_stream_golden.txt"

// inlineThinkingPart is one piece of a scripted upstream turn: answer text that the
// golden test re-chunks, or a fixed frame (reasoning event, tool call) sent as is.
type inlineThinkingPart struct {
	text  string
	frame func(t *testing.T) []byte
}

type inlineThinkingScenario struct {
	name  string
	tools bool
	parts []inlineThinkingPart
}

type inlineThinkingVariant struct {
	name         string
	path         string
	claudeFormat string
	openaiFormat string
	// body builds the request; tag goes into the system prompt so the fake upstream can tell
	// concurrent cases apart.
	body func(tools bool, tag string) string
}

func inlineText(text string) inlineThinkingPart { return inlineThinkingPart{text: text} }

func inlineFrame(frame func(t *testing.T) []byte) inlineThinkingPart {
	return inlineThinkingPart{frame: frame}
}

func inlineReasoning(text string) inlineThinkingPart {
	return inlineFrame(func(t *testing.T) []byte {
		return awsEventStreamFrame(t, "reasoningContentEvent", map[string]interface{}{"text": text})
	})
}

var inlineThinkingScenarios = []inlineThinkingScenario{
	{name: "basic", parts: []inlineThinkingPart{inlineText("<thinking>plan the answer</thinking>\n\nOK, done.")}},
	{name: "mid-text", parts: []inlineThinkingPart{inlineText("Intro words. <thinking>inner plan</thinking> after text.")}},
	{name: "multiple-blocks", parts: []inlineThinkingPart{inlineText("<thinking>first</thinking>A<thinking>second</thinking>\nB")}},
	{name: "unclosed-at-end", parts: []inlineThinkingPart{inlineText("Answer first. <thinking>never closed")}},
	{name: "unclosed-only", parts: []inlineThinkingPart{inlineText("<thinking>only reasoning, no answer")}},
	{name: "close-without-open", parts: []inlineThinkingPart{inlineText("Answer with a stray </thinking> tag.")}},
	{name: "tag-lookalikes", parts: []inlineThinkingPart{inlineText("a <think> b <thinkin c </thinkin d <thinkingx e <THINKING> f")}},
	{name: "code-fence", parts: []inlineThinkingPart{inlineText("```xml\n<thinking>inside fence</thinking>\n```\nafter")}},
	{name: "empty-thinking", parts: []inlineThinkingPart{inlineText("<thinking></thinking>Answer.")}},
	{name: "whitespace-after-close", parts: []inlineThinkingPart{inlineText("<thinking>p</thinking>\n\n \t\nOK\n\n  B")}},
	{name: "open-tag-at-end", parts: []inlineThinkingPart{inlineText("Answer <thinking>")}},
	{name: "long-multibyte", parts: []inlineThinkingPart{inlineText(
		"<thinking>Überlegung: 思考してから答える — 🤔 step one, step two, step three.</thinking>\n\n" +
			"Antwort: 答えは42です 🎉 and some more trailing words to pass fifty runes.")}},
	{name: "long-thinking-long-answer", parts: []inlineThinkingPart{inlineText(
		"Lead-in sentence that is long enough to pass the fifty rune hold. <thinking>" +
			"A long chain of reasoning that keeps going well past twenty runes.</thinking>" +
			"Final answer text that is also longer than fifty runes in total.")}},
	{name: "tool-after-thinking", tools: true, parts: []inlineThinkingPart{
		inlineText("<thinking>need the weather</thinking>\n\nChecking."),
		inlineFrame(weatherToolFrame),
		inlineText("It is sunny."),
	}},
	{name: "unclosed-before-tool", tools: true, parts: []inlineThinkingPart{
		inlineText("<thinking>about to call"),
		inlineFrame(weatherToolFrame),
		inlineText("</thinking>after the tool"),
	}},
	{name: "reasoning-events-then-tags", parts: []inlineThinkingPart{
		inlineReasoning("native plan"),
		inlineFrame(func(t *testing.T) []byte {
			return awsEventStreamFrame(t, "reasoningContentEvent", map[string]interface{}{"signature": fixtureSignature})
		}),
		inlineText("<thinking>tag plan</thinking>\n\nAnswer."),
	}},
	{name: "tags-then-reasoning-event", parts: []inlineThinkingPart{
		inlineText("<thinking>tag plan</thinking>Answer "),
		inlineReasoning("late native"),
		inlineText("tail."),
	}},
	{name: "reasoning-event-inside-open-tag", parts: []inlineThinkingPart{
		inlineText("<thinking>opened"),
		inlineReasoning("native while open"),
		inlineText(" still tag</thinking>Answer."),
	}},
}

func inlineThinkingVariants() []inlineThinkingVariant {
	claude := func(model, thinking string) func(bool, string) string {
		return func(tools bool, tag string) string {
			extra := ""
			if thinking != "" {
				extra += `"thinking":` + thinking + `,`
			}
			if tools {
				extra += `"tools":[{"name":"get_weather","description":"Weather","input_schema":{"type":"object","properties":{"city":{"type":"string"}}}}],`
			}
			return `{"model":"` + model + `","max_tokens":2048,"stream":true,"system":"` + tag + `",` + extra + `"messages":[{"role":"user","content":"hi"}]}`
		}
	}
	openai := func(model, effort string) func(bool, string) string {
		return func(tools bool, tag string) string {
			extra := ""
			if effort != "" {
				extra += `"reasoning_effort":"` + effort + `",`
			}
			if tools {
				extra += `"tools":[{"type":"function","function":{"name":"get_weather","description":"Weather","parameters":{"type":"object","properties":{"city":{"type":"string"}}}}}],`
			}
			return `{"model":"` + model + `","stream":true,` + extra + `"messages":[{"role":"system","content":"` + tag + `"},{"role":"user","content":"hi"}]}`
		}
	}
	enabled := `{"type":"enabled","budget_tokens":1024}`
	return []inlineThinkingVariant{
		{name: "claude-thinking", path: "/v1/messages", claudeFormat: "thinking", body: claude("claude-haiku-4.5", enabled)},
		{name: "claude-omitted", path: "/v1/messages", claudeFormat: "thinking", body: claude("claude-haiku-4.5", `{"type":"enabled","budget_tokens":1024,"display":"omitted"}`)},
		{name: "claude-think", path: "/v1/messages", claudeFormat: "think", body: claude("claude-haiku-4.5", enabled)},
		{name: "claude-reasoning_content", path: "/v1/messages", claudeFormat: "reasoning_content", body: claude("claude-haiku-4.5", enabled)},
		{name: "claude-off", path: "/v1/messages", claudeFormat: "thinking", body: claude("claude-haiku-4.5", "")},
		{name: "claude-suffix-model", path: "/v1/messages", claudeFormat: "thinking", body: claude("claude-sonnet-4.6-thinking", "")},
		{name: "openai-reasoning_content", path: "/v1/chat/completions", openaiFormat: "reasoning_content", body: openai("claude-haiku-4.5", "low")},
		{name: "openai-thinking", path: "/v1/chat/completions", openaiFormat: "thinking", body: openai("claude-haiku-4.5", "low")},
		{name: "openai-think", path: "/v1/chat/completions", openaiFormat: "think", body: openai("claude-haiku-4.5", "low")},
		{name: "openai-off", path: "/v1/chat/completions", openaiFormat: "reasoning_content", body: openai("claude-haiku-4.5", "")},
		{name: "openai-suffix-model", path: "/v1/chat/completions", openaiFormat: "reasoning_content", body: openai("claude-sonnet-4.6-thinking", "")},
	}
}

// chunkRunes cuts text into pieces of size runes; size <= 0 keeps it whole.
func chunkRunes(text string, size int) []string {
	runes := []rune(text)
	if size <= 0 || size >= len(runes) {
		return []string{text}
	}
	var chunks []string
	for len(runes) > 0 {
		n := min(size, len(runes))
		chunks = append(chunks, string(runes[:n]))
		runes = runes[n:]
	}
	return chunks
}

var (
	inlineThinkingTagLike = regexp.MustCompile(`<[^<>]*>?`)
	inlineThinkingCaseTag = regexp.MustCompile(`inline-case-\d+-[a-z0-9]+`)
)

// inlineThinkingChunkings names the ways the scenario's text is fed to the proxy: whole, one
// rune per frame (every tag arrives byte by byte), and 16 runes per frame. With sweep, the
// first text part is also split in two at every boundary in and around each tag-like span,
// so each tag is cut at every position. Frames hold whole runes: the upstream never splits one.
func inlineThinkingChunkings(s inlineThinkingScenario, sweep bool) map[string]func(i int, text string) []string {
	chunkings := map[string]func(int, string) []string{}
	for _, size := range []int{0, 1, 16} {
		name := "whole"
		if size > 0 {
			name = fmt.Sprintf("runes%d", size)
		}
		chunkings[name] = func(_ int, text string) []string { return chunkRunes(text, size) }
	}
	if !sweep {
		return chunkings
	}
	first := s.parts[0].text
	total := utf8.RuneCountInString(first)
	for _, span := range inlineThinkingTagLike.FindAllStringIndex(first, -1) {
		start := utf8.RuneCountInString(first[:span[0]])
		end := utf8.RuneCountInString(first[:span[1]])
		for k := max(1, start-1); k <= min(total-1, end+1); k++ {
			chunkings[fmt.Sprintf("split%03d", k)] = func(i int, text string) []string {
				if i != 0 {
					return []string{text}
				}
				runes := []rune(text)
				return []string{string(runes[:k]), string(runes[k:])}
			}
		}
	}
	return chunkings
}

var inlineThinkingVolatile = []struct {
	re   *regexp.Regexp
	with string
}{
	{regexp.MustCompile(`"created":\d+`), `"created":0`},
	{regexp.MustCompile(`chatcmpl-[0-9a-f-]+`), `chatcmpl-ID`},
	{regexp.MustCompile(`msg_[0-9A-Za-z_-]+`), `msg_ID`},
}

func normalizeInlineThinkingStream(body string) string {
	for _, v := range inlineThinkingVolatile {
		body = v.re.ReplaceAllString(body, v.with)
	}
	return body
}

// readInlineThinkingGolden parses "variant/scenario/chunking sha256-prefix" lines.
func readInlineThinkingGolden(t *testing.T) map[string]string {
	t.Helper()
	raw, err := os.ReadFile(inlineThinkingGoldenPath)
	if err != nil {
		t.Fatalf("read golden (run with -update-inline-thinking-golden to create it): %v", err)
	}
	want := map[string]string{}
	for _, line := range strings.Split(strings.TrimSpace(string(raw)), "\n") {
		key, hash, ok := strings.Cut(line, " ")
		if !ok {
			t.Fatalf("bad golden line %q", line)
		}
		want[key] = hash
	}
	return want
}

// TestInlineThinkingStreamGolden pins the exact SSE bytes /v1/messages and /v1/chat/completions
// stream for inline <thinking> tags. The tag-boundary sweep runs on the "think" formats, whose
// deltas show every block start, continuation and end; the other formats render the same
// pieces and run the coarser chunkings.
func TestInlineThinkingStreamGolden(t *testing.T) {
	seedNativeModels(t, "claude-sonnet-4.6", "claude-haiku-4.5")
	var mu sync.Mutex
	framesByTag := map[string][][]byte{}
	h := newStreamTestHandler(t, func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		tag := inlineThinkingCaseTag.FindString(string(raw))
		mu.Lock()
		frames, ok := framesByTag[tag]
		mu.Unlock()
		if !ok {
			http.Error(w, "unknown case "+tag, http.StatusBadRequest)
			return
		}
		writeFrames(w, frames...)
	})

	type result struct{ key, body string }
	var results []result
	for _, variant := range inlineThinkingVariants() {
		openaiFormat := variant.openaiFormat
		if openaiFormat == "" {
			openaiFormat = "reasoning_content"
		}
		//! The thinking format is global config, so variants run one after another; the
		//! cases of one variant run concurrently.
		if err := config.UpdateThinkingConfig("-thinking", openaiFormat, variant.claudeFormat); err != nil {
			t.Fatalf("thinking config: %v", err)
		}
		sweep := variant.claudeFormat == "think" || variant.openaiFormat == "think"
		var wg sync.WaitGroup
		sem := make(chan struct{}, 8)
		for si, scenario := range inlineThinkingScenarios {
			for name, chunk := range inlineThinkingChunkings(scenario, sweep) {
				var scripted [][]byte
				for i, part := range scenario.parts {
					if part.frame != nil {
						scripted = append(scripted, part.frame(t))
						continue
					}
					for _, piece := range chunk(i, part.text) {
						scripted = append(scripted, answerFrame(t, piece))
					}
				}
				scripted = append(scripted,
					awsEventStreamFrame(t, "metadataEvent", map[string]interface{}{"stopReason": "end_turn"}),
					meteringFrame(t))
				tag := fmt.Sprintf("inline-case-%02d-%s", si, name)
				mu.Lock()
				framesByTag[tag] = scripted
				mu.Unlock()

				key := variant.name + "/" + scenario.name + "/" + name
				request := variant.body(scenario.tools, tag)
				wg.Add(1)
				sem <- struct{}{}
				go func() {
					defer func() { <-sem; wg.Done() }()
					rec := httptest.NewRecorder()
					h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, variant.path, strings.NewReader(request)))
					body := fmt.Sprintf("status=%d\n%s", rec.Code, normalizeInlineThinkingStream(rec.Body.String()))
					mu.Lock()
					results = append(results, result{key, body})
					mu.Unlock()
				}()
			}
		}
		wg.Wait()
	}

	got := map[string]string{}
	bodies := map[string]string{}
	for _, r := range results {
		//! Every scenario is a served turn; anything else means the case never reached its frames.
		if !strings.HasPrefix(r.body, "status=200\n") {
			t.Fatalf("%s: %s", r.key, r.body)
		}
		sum := sha256.Sum256([]byte(r.body))
		got[r.key] = hex.EncodeToString(sum[:8])
		bodies[r.key] = r.body
	}

	keys := make([]string, 0, len(got))
	for key := range got {
		keys = append(keys, key)
	}
	sort.Strings(keys)

	if *updateInlineThinkingGolden {
		var out strings.Builder
		for _, key := range keys {
			out.WriteString(key + " " + got[key] + "\n")
		}
		if err := os.MkdirAll(filepath.Dir(inlineThinkingGoldenPath), 0o755); err != nil {
			t.Fatalf("mkdir: %v", err)
		}
		if err := os.WriteFile(inlineThinkingGoldenPath, []byte(out.String()), 0o644); err != nil {
			t.Fatalf("write golden: %v", err)
		}
		t.Logf("wrote %d cases", len(keys))
		return
	}

	want := readInlineThinkingGolden(t)
	failures := 0
	for _, key := range keys {
		wantHash, ok := want[key]
		switch {
		case !ok:
			t.Errorf("%s: case missing from golden", key)
		case got[key] != wantHash:
			failures++
			if failures <= 3 {
				t.Errorf("%s: stream changed (sha %s, golden %s); got:\n%s", key, got[key], wantHash, bodies[key])
			} else {
				t.Errorf("%s: stream changed", key)
			}
		}
	}
	for key := range want {
		if _, ok := got[key]; !ok {
			t.Errorf("%s: case no longer produced", key)
		}
	}
}
