package proxy

import (
	"encoding/json"
	"fmt"
	"io"
	"maps"
	"regexp"
	"strings"
	"unicode/utf8"
)

//! A file write can take the model a minute, and a client that got the call only when it was
//! complete saw nothing meanwhile. Arguments now go out while Kiro writes them.
//!
//! The price is the silent retry: once a call has begun for the client, a stream that dies in the
//! middle of it ends in an error instead of a second try. So the first toolInputHold bytes are
//! held back. A short call (most of them) still arrives whole, checked and retryable as before,
//! and only a long one streams.
//!
//! The rules that keep it safe:
//!   - One call is open at a time. What Kiro interleaves with it (text, reasoning, other calls)
//!     waits for its end, so clients keep getting closed blocks in order.
//!   - Only OnToolUse finishes a call, after its whole JSON parsed. A broken one is never closed.
//!   - The exception is a call the model could not finish because the answer ended (output cap,
//!     refusal), streamed or not. OnToolCut ends it, and the turn carries that stop reason, as
//!     Anthropic and OpenAI end such a turn. An error there would make the proxy and then the
//!     client repeat the same doomed turn.
//!   - A callback without OnToolInput gets whole calls only. Forced tool choice, checked JSON
//!     answers and hosted web search clear it, since they decide on a call once it is complete.

// toolInputHold is how much of a call's arguments is held back before the call starts to stream.
const toolInputHold = 256

// KiroToolInput is the next part of a tool call's argument JSON. The parts of one call arrive
// together and in order, then OnToolUse or OnToolCut ends it.
type KiroToolInput struct {
	ToolUseID string
	Name      string
	Fragment  string
}

// forwardInput sends on what the client has not seen of a call's arguments, once enough is there.
func (p *pendingToolUses) forwardInput(state *toolUseState, callback *KiroStreamCallback) {
	if callback == nil || callback.OnToolInput == nil || state.Name == "" || state.Dropped {
		return
	}
	raw := state.InputBuffer.String()
	if p.open == nil {
		//! A made-up ID may still be swapped for Kiro's own, and only an object can be arguments.
		if state.GeneratedID || len(raw) < toolInputHold || !strings.HasPrefix(strings.TrimSpace(raw), "{") {
			return
		}
		p.open = state
	}
	if p.open != state || len(raw) == state.Sent {
		return
	}
	fragment := raw[state.Sent:]
	state.Sent = len(raw)
	callback.OnToolInput(KiroToolInput{ToolUseID: state.ToolUseID, Name: state.Name, Fragment: fragment})
}

// next returns the stream's next event, holding back the ones that must wait for the open call.
func (p *pendingToolUses) next(source kiroEventSource) (kiroStreamEvent, error) {
	for i, event := range p.waiting {
		if !p.mustWait(event) {
			p.waiting = append(p.waiting[:i:i], p.waiting[i+1:]...)
			return event, nil
		}
	}
	for !p.ended {
		event, err := source()
		if err != nil {
			p.ended = true
			return event, err
		}
		event = p.nameOwner(event)
		if !p.mustWait(event) {
			return event, nil
		}
		p.waiting = append(p.waiting, event)
	}
	return kiroStreamEvent{}, io.EOF
}

func isToolStreamEvent(event kiroStreamEvent) bool {
	return event.Type == "toolUseEvent" || event.Type == kiroToolUseDropEvent
}

func (p *pendingToolUses) mustWait(event kiroStreamEvent) bool {
	if p.open == nil {
		return false
	}
	if isToolStreamEvent(event) {
		id := toolEventID(event.Event)
		return id != "" && id != p.open.ToolUseID
	}
	return event.Type == "assistantResponseEvent" || event.Type == "reasoningContentEvent"
}

// nameOwner gives a fragment without an ID the ID of the waiting call it continues; it would
// otherwise join the open one.
func (p *pendingToolUses) nameOwner(event kiroStreamEvent) kiroStreamEvent {
	if p.open == nil || !isToolStreamEvent(event) {
		return event
	}
	if id := toolEventID(event.Event); id != "" {
		p.lastWaiting = ""
		if id != p.open.ToolUseID {
			p.lastWaiting = id
		}
		return event
	}
	if p.lastWaiting != "" && firstStringField(event.Event, "name", "toolName", "tool_name") == "" {
		event.Event = maps.Clone(event.Event)
		event.Event["toolUseId"] = p.lastWaiting
	}
	return event
}

// cutTool reports a call the model could not finish.
func (c *KiroStreamCallback) cutTool(state *toolUseState) {
	if c.OnToolCut != nil {
		c.OnToolCut(KiroToolInput{ToolUseID: state.ToolUseID, Name: state.Name, Fragment: state.InputBuffer.String()})
	}
}

// endOpen settles the call still open when the stream ended. turn holds the stop reason that
// tells a call the model could not finish from a stream that broke.
func (p *pendingToolUses) endOpen(turn streamTurnSignals, callback *KiroStreamCallback) error {
	state := p.open
	var err error
	if state.Dropped {
		err = fmt.Errorf("%w: %s", errIncompleteKiroToolInput, state.Name)
	} else {
		err = finishToolUse(state, callback)
	}
	if err != nil {
		if !isExplicitNonEndTurnStop(turn.stopReason) {
			return err
		}
		callback.cutTool(state)
	}
	p.remove(state.ToolUseID)
	return nil
}

// openToolCall is a handler's record of the call whose arguments are going out, and of the
// calls the answer's end cut short.
type openToolCall struct {
	id   string
	text strings.Builder
	// cut is set once a call of the turn ended before the model finished it, and cutOutput
	// estimates the output spent on such calls.
	cut       bool
	cutOutput int
}

// begin records a part and reports whether it is the first one of its call.
func (c *openToolCall) begin(input KiroToolInput) bool {
	first := c.id == "" || c.id != input.ToolUseID
	if first {
		c.id = input.ToolUseID
		c.text.Reset()
	}
	c.text.WriteString(input.Fragment)
	return first
}

func (c *openToolCall) end() { c.id = "" }

// cutShort records a call the model could not finish and reports whether part of it went out,
// so the handler must close it.
func (c *openToolCall) cutShort(call KiroToolInput) bool {
	c.cut = true
	c.cutOutput += estimateApproxTokens(call.Name) + estimateApproxTokens(call.Fragment)
	return c.id != "" && c.id == call.ToolUseID
}

// finished is how many calls the client may run. A turn cut inside a call reports its stop
// reason instead of asking for tools.
func (c *openToolCall) finished(calls int) int {
	if c.cut {
		return 0
	}
	return calls
}

// customToolInput is a custom tool's plain text, decoded from the {"input": "..."} object Kiro
// writes while that object is still incomplete.
type customToolInput struct {
	// raw is the JSON not decoded yet.
	raw     string
	started bool
	done    bool
	text    strings.Builder
}

var customToolInputOpening = regexp.MustCompile(`^\s*\{\s*"input"\s*:\s*"`)

// push takes the next JSON fragment and returns the text it completes.
func (c *customToolInput) push(fragment string) string {
	if c.done {
		return ""
	}
	c.raw += fragment
	if !c.started {
		opening := customToolInputOpening.FindString(c.raw)
		if opening == "" {
			return ""
		}
		c.started = true
		c.raw = c.raw[len(opening):]
	}
	n, closed := completeJSONStringPart(c.raw)
	var text string
	if err := json.Unmarshal([]byte(`"`+c.raw[:n]+`"`), &text); err != nil {
		//! The whole arguments are broken JSON then, and the call fails when they are parsed.
		c.done = true
		return ""
	}
	c.raw = c.raw[n:]
	c.done = closed
	c.text.WriteString(text)
	return text
}

// finish returns the text push has not returned, given the complete input.
func (c *customToolInput) finish(input string) string {
	rest, ok := strings.CutPrefix(input, c.text.String())
	if !ok {
		return ""
	}
	c.text.WriteString(rest)
	return rest
}

// completeJSONStringPart is the length of the start of a JSON string's body that decodes by
// itself: it stops before a cut escape, a lone first half of a surrogate pair and a cut UTF-8
// character. closed says it reached the string's closing quote.
func completeJSONStringPart(s string) (n int, closed bool) {
	for n < len(s) {
		switch c := s[n]; {
		case c == '"':
			return n, true
		case c == '\\':
			size := 2
			if n+1 < len(s) && s[n+1] == 'u' {
				size = 6
			}
			if n+size > len(s) {
				return n, false
			}
			if size == 6 && isHighSurrogateEscape(s[n:]) {
				rest := s[n+size:]
				if len(rest) < 6 && (rest == "" || strings.HasPrefix(rest, `\u`) || rest == `\`) {
					return n, false
				}
			}
			n += size
		case c < utf8.RuneSelf:
			n++
		default:
			if !utf8.FullRuneInString(s[n:]) {
				return n, false
			}
			_, size := utf8.DecodeRuneInString(s[n:])
			n += size
		}
	}
	return n, false
}

// isHighSurrogateEscape reports whether the \u escape s starts with is \uD800 to \uDBFF.
func isHighSurrogateEscape(s string) bool {
	return (s[2] == 'd' || s[2] == 'D') && strings.IndexByte("89abAB", s[3]) >= 0
}
