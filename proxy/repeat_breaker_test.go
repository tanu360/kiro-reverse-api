package proxy

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"kiro-proxy/config"
)

func stopRepetitionOn(t *testing.T) {
	t.Helper()
	if err := config.UpdateStopRepetition(true); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = config.UpdateStopRepetition(false) })
}

// brokenAt feeds text in chunks of the given size and returns how many bytes went in before the
// breaker tripped, or -1.
func brokenAt(text string, chunk int) int {
	b := &repeatBreaker{}
	for i := 0; i < len(text); i += chunk {
		end := min(i+chunk, len(text))
		if b.add(text[i:end]) {
			return end
		}
	}
	return -1
}

func TestRepeatBreakerFindsRunawayText(t *testing.T) {
	line200 := strings.Repeat("x", 99) + strings.Repeat("y", 99) + "z\n"
	for name, tc := range map[string]struct {
		unit string
		want int
	}{
		"one character": {"0", repeatMinBytes},
		"token":         {" the", repeatMinBytes},
		"phrase":        {"I'll check the file now. ", repeatMinBytes},
		"line":          {"Let me continue with the next step.\n", repeatMinBytes},
		"other script":  {"続けます。", repeatMinBytes},
		"longest":       {line200, repeatMinTimes * len(line200)},
	} {
		for _, chunk := range []int{1, 3, 7, 64, 1 << 20} {
			t.Run(fmt.Sprintf("%s/%d", name, chunk), func(t *testing.T) {
				text := "An answer that starts well, " + strings.Repeat(tc.unit, 30000/len(tc.unit))
				intro := len("An answer that starts well, ")
				got := brokenAt(text, chunk)
				if chunk > len(text) {
					if got != len(text) {
						t.Fatalf("one big chunk: tripped at %d", got)
					}
					return
				}
				if got < tc.want || got > tc.want+intro+chunk {
					t.Fatalf("tripped after %d bytes, want about %d", got, tc.want)
				}
			})
		}
	}
	if got := brokenAt(strings.Repeat(line200+"!", 400), 9); got != -1 {
		t.Fatalf("a unit longer than %d bytes tripped at %d", repeatMaxPeriod, got)
	}
}

func TestRepeatBreakerLeavesRealAnswersAlone(t *testing.T) {
	var table, minified, art, hexdump strings.Builder
	table.WriteString("| id | status | note |\n|" + strings.Repeat("-", 400) + "|---|---|\n")
	for i := range 3000 {
		fmt.Fprintf(&table, "| %d | ok | - |\n", i)
		fmt.Fprintf(&minified, `{"id":%d,"tags":[],"on":true},`, i)
		fmt.Fprintf(&art, "%s/\\%s\n", strings.Repeat(" ", i%40), strings.Repeat("#", 2*(i%40)))
		fmt.Fprintf(&hexdump, "%08x  00 00 00 00 00 00 00 00  00 00 00 00 00 00 00 00\n", i*16)
	}
	for name, text := range map[string]string{
		"table":              table.String(),
		"minified data":      minified.String(),
		"ASCII art":          art.String(),
		"hex dump of zeros":  hexdump.String(),
		"separators":         strings.Repeat(strings.Repeat("=", 4000)+"\nSection\n", 10),
		"same code line":     "f(\n" + strings.Repeat("    push(0);\n", 600) + ")",
		"blank indentation":  strings.Repeat(" ", 8000) + "x",
		"long line 90 times": strings.Repeat(strings.Repeat("ab ", 60)+"\n", 90),
	} {
		if got := brokenAt(text, 11); got != -1 {
			t.Errorf("%s: tripped at byte %d of %d", name, got, len(text))
		}
	}
}

func TestRepeatBreakerIsOffByDefault(t *testing.T) {
	newResponsesTestHandler(t, func(http.ResponseWriter, *http.Request) {})
	if newRepeatBreaker() != nil || newOutputLimiter(t.Context(), limitPayload(0), &KiroStreamCallback{}) != nil {
		t.Fatal("the breaker works without the setting")
	}
}

func TestRepeatBreakerLeavesToolArgumentsAlone(t *testing.T) {
	stream := &limitedStream{tools: []KiroToolUse{{ToolUseID: "t1", Name: "write", Input: map[string]interface{}{"text": strings.Repeat("0", 50000)}}}}
	var got limitRecorder
	limiter := &outputLimiter{repeats: &repeatBreaker{}, downstream: got.callback()}
	if err := limiter.run(t.Context(), func(ctx context.Context, cb *KiroStreamCallback) error {
		return stream.call(ctx, nil, nil, cb)
	}); err != nil {
		t.Fatal(err)
	}
	if len(got.tools) != 1 || got.stop != "end_turn" {
		t.Fatalf("%d calls, stop %q", len(got.tools), got.stop)
	}
}

// loopingUpstream answers with one line after the other, without end, until it is hung up on.
func loopingUpstream(t *testing.T, calls *atomic.Int32, hungUp chan<- struct{}, frame func() []byte) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.Header().Set("Content-Type", "application/vnd.amazon.eventstream")
		data := frame()
		for sent := 0; sent < 64<<20; sent += len(data) {
			if _, err := w.Write(data); err != nil || r.Context().Err() != nil {
				hungUp <- struct{}{}
				return
			}
			w.(http.Flusher).Flush()
		}
		t.Error("the upstream call was never stopped")
		hungUp <- struct{}{}
	}
}

func TestRunawayReplyIsEnded(t *testing.T) {
	const line = "Let me continue with the next step.\n"
	webSearch := map[string]string{
		"/v1/messages":         `{"type":"web_search_20250305","name":"web_search"}`,
		"/v1/chat/completions": "",
		"/v1/responses":        `{"type":"web_search"}`,
	}
	run := func(t *testing.T, api cutCallRequest, stream bool, extra string, frame func() []byte, text bool) {
		var calls atomic.Int32
		hungUp := make(chan struct{}, 4)
		h := newResponsesTestHandler(t, loopingUpstream(t, &calls, hungUp, frame))
		stopRepetitionOn(t)
		body := postCutCall(t, h, api, stream, extra)
		if got := api.reason(t, body, stream); got != api.want["MAX_TOKENS"] || calls.Load() != 1 {
			t.Fatalf("reason %q after %d calls: %.600s", got, calls.Load(), body)
		}
		select {
		case <-hungUp:
		case <-time.After(10 * time.Second):
			t.Fatal("the upstream call still runs")
		}
		//! Loose bounds: a delta can end inside a line, and Responses sends the whole text again in
		//! its closing events.
		if got, cut := strings.Count(string(body), "next step."), repeatMinBytes/len(line); text && (got < cut/2 || got > 8*cut) {
			t.Fatalf("the client got %d lines", got)
		}
		if row := onlyLoggedRequest(t); row.StopReason != stopRepetition || row.Status != http.StatusOK || row.OutTokens < 1000 {
			t.Fatalf("logged stop %q, status %d, %d output tokens", row.StopReason, row.Status, row.OutTokens)
		}
	}
	eachCutCallAPI(t, func(t *testing.T, api cutCallRequest, stream bool) {
		text := func() []byte {
			return awsEventStreamFrame(t, "assistantResponseEvent", map[string]interface{}{"content": line})
		}
		reasoning := func() []byte {
			return awsEventStreamFrame(t, "reasoningContentEvent", map[string]interface{}{"text": line})
		}
		t.Run("answer", func(t *testing.T) { run(t, api, stream, "", text, true) })
		t.Run("reasoning", func(t *testing.T) { run(t, api, stream, "", reasoning, false) })
		t.Run("web search", func(t *testing.T) {
			extra := ""
			if tool := webSearch[api.path]; tool != "" {
				api.body = strings.TrimSuffix(api.body, "]") + "," + tool + "]"
			} else {
				extra = `,"web_search_options":{}`
			}
			run(t, api, stream, extra, text, true)
		})
	})
}

func TestStopRepetitionSetting(t *testing.T) {
	h := newResponsesTestHandler(t, func(http.ResponseWriter, *http.Request) {})
	config.SetPassword("admin-password")
	t.Cleanup(func() { _ = config.UpdateStopRepetition(false) })
	read := func() interface{} {
		return jsonAt(t, serveRegionTestAdmin(h, http.MethodGet, "/admin/api/settings", "").Body.Bytes(), "stopRepetition")
	}
	if read() != false {
		t.Fatal("not off by default")
	}
	if rec := serveRegionTestAdmin(h, http.MethodPost, "/admin/api/settings", `{"stopRepetition":true}`); rec.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body)
	}
	if read() != true {
		t.Fatal("not saved")
	}
}
