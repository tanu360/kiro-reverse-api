package proxy

import (
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	thinkingOpenTag  = "<thinking>"
	thinkingCloseTag = "</thinking>"
)

// ! Kiro has no native reasoning channel for the Responses API; thinking arrives inline
// ! as <thinking>...</thinking> inside the normal assistant text stream. Tags can be split
// ! across chunks, so by default the splitter holds back only the buffer suffix that could
// ! still grow into a tag and releases everything else immediately. Only blocks that open the
// ! answer are thinking: a tag after visible text is the answer quoting it, and reading it as a
// ! block sent the rest of the answer to the thinking channel.
type thinkingTagSplitter struct {
	buf     string
	inBlock bool
	// answering is set once visible answer text started; from then on tags are plain text.
	answering bool
	// hold, when set, replaces the partial-tag hold-back: it returns how many trailing bytes
	// of a buffer with no complete tag stay buffered for the next chunk.
	hold func(buf string, inBlock bool) int
}

// ! thinkingSplitSink receives what the splitter separates. open marks a <thinking> tag;
// ! thinking gets reasoning text, with end set on the piece the closing tag ends (possibly
// ! empty) and on the remainder a flush releases from an unterminated block.
type thinkingSplitSink struct {
	text     func(string)
	open     func()
	thinking func(text string, end bool)
}

// ! Push feeds one upstream chunk; onText receives visible answer text and onThinking
// ! receives reasoning text, both already stripped of the tags themselves.
func (s *thinkingTagSplitter) Push(text string, onText, onThinking func(string)) {
	s.PushEvents(text, plainThinkingSplitSink(onText, onThinking))
}

// ! Flush releases whatever is buffered once the upstream stream ends. An unterminated
// ! thinking block is treated as reasoning so a truncated tag never leaks into the answer.
func (s *thinkingTagSplitter) Flush(onText, onThinking func(string)) {
	s.FlushEvents(plainThinkingSplitSink(onText, onThinking))
}

// PushEvents is Push for callers that also need the block boundaries.
func (s *thinkingTagSplitter) PushEvents(text string, sink thinkingSplitSink) {
	if text == "" {
		return
	}
	s.buf += text
	s.drain(false, sink)
}

// FlushEvents is Flush for callers that also need the block boundaries.
func (s *thinkingTagSplitter) FlushEvents(sink thinkingSplitSink) {
	s.drain(true, sink)
}

func plainThinkingSplitSink(onText, onThinking func(string)) thinkingSplitSink {
	return thinkingSplitSink{
		text: onText,
		thinking: func(text string, _ bool) {
			emitSplit(onThinking, text)
		},
	}
}

func (s *thinkingTagSplitter) drain(final bool, sink thinkingSplitSink) {
	for {
		if !s.inBlock && !s.answering {
			head := strings.TrimLeftFunc(s.buf, unicode.IsSpace)
			if strings.HasPrefix(head, thinkingOpenTag) {
				emitSplit(sink.text, s.buf[:len(s.buf)-len(head)])
				s.buf = head[len(thinkingOpenTag):]
				s.inBlock = true
				if sink.open != nil {
					sink.open()
				}
				continue
			}
			s.answering = head != "" && (final || !strings.HasPrefix(thinkingOpenTag, head))
		}
		if s.inBlock {
			if idx := strings.Index(s.buf, thinkingCloseTag); idx != -1 {
				sink.thinking(s.buf[:idx], true)
				s.buf = s.buf[idx+len(thinkingCloseTag):]
				s.inBlock = false
				continue
			}
		}
		if final {
			s.release(len(s.buf), true, sink)
			return
		}
		s.release(len(s.buf)-s.holdLen(), false, sink)
		return
	}
}

// release hands the first n buffered bytes to the sink of the current block state.
func (s *thinkingTagSplitter) release(n int, end bool, sink thinkingSplitSink) {
	if n <= 0 {
		return
	}
	text := s.buf[:n]
	s.buf = s.buf[n:]
	if s.inBlock {
		sink.thinking(text, end)
		return
	}
	emitSplit(sink.text, text)
}

func (s *thinkingTagSplitter) holdLen() int {
	if s.hold != nil {
		return s.hold(s.buf, s.inBlock)
	}
	switch {
	case s.inBlock:
		return partialTagSuffixLen(s.buf, thinkingCloseTag)
	case s.answering:
		return 0
	}
	return partialTagSuffixLen(s.buf, thinkingOpenTag)
}

func emitSplit(sink func(string), text string) {
	if text != "" && sink != nil {
		sink(text)
	}
}

// ! partialTagSuffixLen reports how many trailing bytes of s form a proper prefix of tag,
// ! i.e. the bytes that must stay buffered because they may complete the tag next chunk.
// ! Tags are ASCII, so cutting before them never splits a multi-byte rune.
func partialTagSuffixLen(s, tag string) int {
	maxLen := len(tag) - 1
	if maxLen > len(s) {
		maxLen = len(s)
	}
	for k := maxLen; k > 0; k-- {
		if strings.HasSuffix(s, tag[:k]) {
			return k
		}
	}
	return 0
}

// ! chatThinkingHold is the hold-back of the Claude and OpenAI chat streams: answer text is
// ! released once more than 50 runes are buffered and thinking once more than 20, keeping
// ! the last 15 runes, more than any partial tag. Small upstream chunks coalesce into fewer deltas.
func chatThinkingHold(buf string, inBlock bool) int {
	limit := 50
	if inBlock {
		limit = 20
	}
	if utf8.RuneCountInString(buf) <= limit {
		return len(buf)
	}
	keep := len(buf)
	for range 15 {
		_, size := utf8.DecodeLastRuneInString(buf[:keep])
		keep -= size
	}
	return len(buf) - keep
}

// ! chatThinkingStates splits inline thinking for the Claude and OpenAI chat streams. send
// ! gets each piece with the state it renders: 0 answer text, 1 the first piece of a thinking
// ! block, 2 a later piece, 3 the piece that ends the block. started is shared with the
// ! caller's reasoning-event path; source decides whether tags or reasoning events carry thinking.
type chatThinkingStates struct {
	splitter thinkingTagSplitter
	send     func(text string, state int)
	source   *thinkingStreamSource
	started  *bool
	// drop is set while a tag block lost to reasoning events and is discarded.
	drop bool
}

func newChatThinkingStates(send func(string, int), source *thinkingStreamSource, started *bool) *chatThinkingStates {
	return &chatThinkingStates{
		splitter: thinkingTagSplitter{hold: chatThinkingHold},
		send:     send,
		source:   source,
		started:  started,
	}
}

func (c *chatThinkingStates) Push(text string) {
	c.splitter.PushEvents(text, c.sink())
}

// ! Flush releases the buffer and ends an open block: the client saw it close, so text
// ! after a tool call is answer again.
func (c *chatThinkingStates) Flush() {
	wasInBlock := c.splitter.inBlock
	c.splitter.FlushEvents(c.sink())
	if wasInBlock {
		c.splitter.inBlock = false
		c.drop = false
		*c.started = false
	}
}

func (c *chatThinkingStates) sink() thinkingSplitSink {
	return thinkingSplitSink{
		text: func(text string) { c.send(text, 0) },
		open: func() {
			c.drop = !allowTagSource(c.source)
			*c.started = false
		},
		thinking: func(text string, end bool) {
			if !c.drop {
				switch {
				case end && !*c.started:
					c.send(text, 1)
					c.send("", 3)
				case end:
					c.send(text, 3)
				case !*c.started:
					c.send(text, 1)
					*c.started = true
				default:
					c.send(text, 2)
				}
			}
			if end {
				c.drop = false
				*c.started = false
			}
		},
	}
}
