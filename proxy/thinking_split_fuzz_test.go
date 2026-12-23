package proxy

import (
	"strings"
	"testing"
	"unicode/utf8"
)

type thinkingSegment struct {
	thinking bool
	text     string
}

// referenceThinkingSplit is the splitter's contract on the whole stream at once: blocks that
// open the answer are reasoning (an unterminated one to the end), the rest is answer, tags included.
func referenceThinkingSplit(s string) []thinkingSegment {
	var segments []thinkingSegment
	for {
		space, rest, ok := strings.Cut(s, thinkingOpenTag)
		if !ok || strings.TrimSpace(space) != "" {
			return append(segments, thinkingSegment{false, s})
		}
		block, after, _ := strings.Cut(rest, thinkingCloseTag)
		segments = append(segments, thinkingSegment{false, space}, thinkingSegment{true, block})
		s = after
	}
}

// mergeThinkingSegments drops empty segments and joins neighbours of the same kind, which is
// all a client can observe of the emitted sequence.
func mergeThinkingSegments(segments []thinkingSegment) []thinkingSegment {
	var out []thinkingSegment
	for _, seg := range segments {
		if seg.text == "" {
			continue
		}
		if n := len(out); n > 0 && out[n-1].thinking == seg.thinking {
			out[n-1].text += seg.text
			continue
		}
		out = append(out, seg)
	}
	return out
}

// thinkingChunks cuts input into pieces whose lengths come from cuts (a zero byte is an empty
// chunk). Valid UTF-8 input is only cut between runes, as upstream JSON strings always are.
func thinkingChunks(input string, cuts []byte) []string {
	var chunks []string
	rest := input
	for _, c := range cuts {
		if rest == "" {
			break
		}
		n := int(c) % 24
		if n > len(rest) {
			n = len(rest)
		}
		if utf8.ValidString(input) {
			for n < len(rest) && !utf8.RuneStart(rest[n]) {
				n++
			}
		}
		chunks = append(chunks, rest[:n])
		rest = rest[n:]
	}
	return append(chunks, rest)
}

func runThinkingSplitter(t *testing.T, chunks []string, checkUTF8 bool) []thinkingSegment {
	t.Helper()
	var s thinkingTagSplitter
	var segments []thinkingSegment
	emit := func(thinking bool) func(string) {
		return func(text string) {
			if text == "" {
				t.Fatalf("splitter emitted an empty %v segment", thinking)
			}
			if checkUTF8 && !utf8.ValidString(text) {
				t.Fatalf("splitter cut a rune: %q", text)
			}
			segments = append(segments, thinkingSegment{thinking, text})
		}
	}
	for _, chunk := range chunks {
		s.Push(chunk, emit(false), emit(true))
	}
	s.Flush(emit(false), emit(true))
	if s.buf != "" {
		t.Fatalf("buffer not drained after Flush: %q", s.buf)
	}
	return mergeThinkingSegments(segments)
}

func FuzzThinkingTagSplitter(f *testing.F) {
	seeds := []struct {
		input string
		cuts  []byte
	}{
		{"", nil},
		{"plain answer", []byte{3}},
		{"<thinking>reason</thinking>answer", []byte{1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1}},
		{"<thinking>reason</thinking>answer", []byte{5, 9, 3}},
		{"before<thinking>mid</thinking>after<thinking>again</thinking>", []byte{7, 2, 13}},
		{"<thinking>cut off mid thought", []byte{4}},
		{"<thin<thinking>king>x</thinking>", []byte{3, 3, 3}},
		{"</thinking><thinking></thinking>", []byte{0, 0, 11}},
		{"a < b <thinking>c < d</thinking</thinking>", []byte{2, 6, 1, 1}},
		{"<thinking>日本語の推論</thinking>答え", []byte{1, 2, 3, 4, 5}},
		{"<<<<<thinking>>>>>", []byte{1, 1, 1, 1}},
		{"<thinking", []byte{8}},
		{"text ending in <", nil},
	}
	for _, seed := range seeds {
		f.Add(seed.input, seed.cuts)
	}
	f.Fuzz(func(t *testing.T, input string, cuts []byte) {
		checkUTF8 := utf8.ValidString(input)
		want := mergeThinkingSegments(referenceThinkingSplit(input))
		whole := runThinkingSplitter(t, []string{input}, checkUTF8)
		chunks := thinkingChunks(input, cuts)
		if strings.Join(chunks, "") != input {
			t.Fatalf("chunking lost bytes")
		}
		chunked := runThinkingSplitter(t, chunks, checkUTF8)
		if !equalThinkingSegments(whole, want) {
			t.Fatalf("one chunk:\n got %+v\nwant %+v", whole, want)
		}
		if !equalThinkingSegments(chunked, want) {
			t.Fatalf("chunks %q:\n got %+v\nwant %+v", chunks, chunked, want)
		}
	})
}

func equalThinkingSegments(a, b []thinkingSegment) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}
