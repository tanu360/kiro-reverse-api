package proxy

import "kiro-proxy/config"

//! A model can fall into a loop and write the same token or line until it reaches its output cap
//! (long conversations on Opus, kiro.rs #16). The client reads and pays for all of it, and the
//! history it keeps makes the next turn loop again. With the setting on, the output limiter ends
//! such a reply the way it ends one at max_tokens.
//!
//! Text only counts when it repeats exactly, with nothing else in between: 8 KB of one phrase of
//! up to 200 bytes, at least 100 times over. Separators, tables, indentation, ASCII art and
//! minified data stay far below that, and a list whose items differ in one digit never counts. A
//! reply that was asked for ("write a thousand zeros in a row", times eight) can reach it, so it
//! is off by default. Tool call arguments are not checked: a file may well be 8 KB of zeros, and
//! a call cut in half is worth nothing.

const (
	repeatMaxPeriod = 200
	repeatMinBytes  = 8 << 10
	repeatMinTimes  = 100
)

// stopRepetition is the stop reason of a reply the breaker ended. Clients get their API's word
// for a reply that was cut short, and the request log keeps this one.
const stopRepetition = "repetition"

// repeatBreaker finds text that repeats itself. For every period up to repeatMaxPeriod it counts
// how many bytes in a row equal the byte one period before.
type repeatBreaker struct {
	last [repeatMaxPeriod]byte
	seen int
	run  [repeatMaxPeriod + 1]int
}

// newRepeatBreaker returns nil while the setting is off.
func newRepeatBreaker() *repeatBreaker {
	if !config.GetStopRepetition() {
		return nil
	}
	return &repeatBreaker{}
}

// add takes the reply's next text and reports whether the reply only repeats itself by now.
func (b *repeatBreaker) add(text string) bool {
	if b == nil {
		return false
	}
	for i := range len(text) {
		c := text[i]
		for period := 1; period <= min(b.seen, repeatMaxPeriod); period++ {
			if b.last[(b.seen-period)%repeatMaxPeriod] != c {
				b.run[period] = 0
				continue
			}
			b.run[period]++
			if b.run[period]+period >= max(repeatMinBytes, repeatMinTimes*period) {
				return true
			}
		}
		b.last[b.seen%repeatMaxPeriod] = c
		b.seen++
	}
	return false
}
