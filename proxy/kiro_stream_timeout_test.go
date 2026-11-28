package proxy

import (
	"context"
	"errors"
	"net/http"
	"sync/atomic"
	"testing"
	"time"

	"kiro-proxy/config"
)

func TestKiroStreamClientHasNoTotalTimeout(t *testing.T) {
	//! Upstream Kiro-Go #133: Client.Timeout also bounds the body and cut every turn past five minutes.
	oldStream, oldRest := kiroHttpStore.Load(), kiroRestHttpStore.Load()
	t.Cleanup(func() {
		kiroHttpStore.Store(oldStream)
		kiroRestHttpStore.Store(oldRest)
	})
	InitKiroHttpClient("")

	const proxyURL = "http://127.0.0.1:1"
	t.Cleanup(func() { proxyClientCache.Delete(proxyURL) })
	for name, client := range map[string]*http.Client{
		"default": kiroHttpStore.Load(),
		"proxied": GetClientForProxy(proxyURL),
	} {
		if client.Timeout != 0 {
			t.Fatalf("%s stream client has a total timeout %v", name, client.Timeout)
		}
		base := client.Transport
		if bounded, isBounded := base.(interface{ Unwrap() http.RoundTripper }); isBounded {
			base = bounded.Unwrap()
		}
		transport, ok := base.(*http.Transport)
		if !ok || transport.ResponseHeaderTimeout <= 0 {
			t.Fatalf("%s stream client needs a response header timeout, got %#v", name, client.Transport)
		}
	}
	if kiroRestHttpStore.Load().Timeout <= 0 {
		t.Fatal("REST calls must keep their total timeout")
	}
}

// The idle error can reach the request log, so it names the wait as the UI
// does: "3m", not Go's "3m0s".
func TestIdleStreamErrorWritesTheWaitInPlainUnits(t *testing.T) {
	for idle, want := range map[time.Duration]string{
		3 * time.Minute:  "upstream stream idle timeout: no data for 3m",
		90 * time.Second: "upstream stream idle timeout: no data for 1m 30s",
	} {
		if got := (&idleTimeoutBody{idle: idle}).idleError().Error(); got != want {
			t.Errorf("idle %v: %q, want %q", idle, got, want)
		}
	}
}

func setStreamIdleTimeout(t *testing.T, d time.Duration) {
	t.Helper()
	old := kiroStreamIdleTimeout
	kiroStreamIdleTimeout = d
	t.Cleanup(func() { kiroStreamIdleTimeout = old })
}

func hangUntilClientLeaves(w http.ResponseWriter, r *http.Request, frames ...[]byte) {
	w.WriteHeader(http.StatusOK)
	for _, frame := range frames {
		_, _ = w.Write(frame)
	}
	w.(http.Flusher).Flush()
	select {
	case <-r.Context().Done():
	case <-time.After(5 * time.Second):
	}
}

func TestCallKiroAPIIdleStreamFailsSoftly(t *testing.T) {
	setStreamIdleTimeout(t, 100*time.Millisecond)
	var calls atomic.Int32
	h := newStreamTestHandler(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		hangUntilClientLeaves(w, r, awsEventStreamFrame(t, "assistantResponseEvent", map[string]interface{}{"content": "partial"}))
	})
	h.pool.RecordSuccess("only")
	t.Cleanup(func() { h.pool.RecordSuccess("only") })

	start := time.Now()
	err := CallKiroAPIContext(context.Background(), testAccount(t), testKiroPayload(), &KiroStreamCallback{OnText: func(string, bool) {}})
	if !errors.Is(err, errKiroStreamIdle) || !isStreamIntegrityError(err) {
		t.Fatalf("expected a soft idle-stream error, got %v", err)
	}
	if elapsed := time.Since(start); elapsed > 3*time.Second {
		t.Fatalf("idle stream detected too late: %v", elapsed)
	}
	if calls.Load() != 1 {
		t.Fatalf("output already reached the caller, so no retry is allowed; got %d calls", calls.Load())
	}
	h.handleAccountFailure(testAccount(t), err)
	if until := h.pool.CooldownUntil("only"); !until.IsZero() {
		t.Fatalf("an idle upstream stream must not cool the account, cooldown until %v", until)
	}
}

func TestCallKiroAPIRetriesIdleStreamBeforeOutput(t *testing.T) {
	setStreamIdleTimeout(t, 100*time.Millisecond)
	var calls atomic.Int32
	newStreamTestHandler(t, func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) == 1 {
			hangUntilClientLeaves(w, r)
			return
		}
		writeFrames(w, awsEventStreamFrame(t, "assistantResponseEvent", map[string]interface{}{"content": "second try"}), meteringFrame(t))
	})

	var text string
	err := CallKiroAPIContext(context.Background(), testAccount(t), testKiroPayload(), &KiroStreamCallback{OnText: func(s string, _ bool) { text += s }})
	if err != nil || calls.Load() != 2 || text != "second try" {
		t.Fatalf("err=%v calls=%d text=%q, want the silent attempt retried", err, calls.Load(), text)
	}
}

// OnStreamOpen marks the moment Kiro accepted the request: a refused one never opens the stream.
func TestCallKiroAPIOpensTheStreamOnlyOnceKiroAccepts(t *testing.T) {
	var status atomic.Int32
	status.Store(http.StatusTooManyRequests)
	newStreamTestHandler(t, func(w http.ResponseWriter, _ *http.Request) {
		if code := int(status.Load()); code != http.StatusOK {
			http.Error(w, `{"message":"Too many requests"}`, code)
			return
		}
		writeFrames(w, awsEventStreamFrame(t, "assistantResponseEvent", map[string]interface{}{"content": "hi"}), meteringFrame(t))
	})
	var events []string
	callback := &KiroStreamCallback{
		OnStreamOpen: func() { events = append(events, "open") },
		OnText:       func(string, bool) { events = append(events, "text") },
	}

	if err := CallKiroAPIContext(context.Background(), testAccount(t), testKiroPayload(), callback); err == nil || len(events) != 0 {
		t.Fatalf("err=%v events=%v, want the refused request to open nothing", err, events)
	}
	status.Store(http.StatusOK)
	if err := CallKiroAPIContext(context.Background(), testAccount(t), testKiroPayload(), callback); err != nil || len(events) < 2 || events[0] != "open" || events[1] != "text" {
		t.Fatalf("err=%v events=%v, want the stream opened before its first text", err, events)
	}
}

func TestCallKiroResponsesOpensTheStreamOnAccept(t *testing.T) {
	newStubChatAPIFlag(t)
	account := flagTestAccount(t, "responses-open")
	if err := config.UpdateChatAPI("responses"); err != nil {
		t.Fatalf("set mode: %v", err)
	}
	upstream := &chatAPITestUpstream{
		legacyAns: func() *http.Response { t.Fatal("generateAssistantResponse must not be called"); return nil },
		respAns:   func(int) *http.Response { return httpAnswer(http.StatusOK, "text/event-stream", recordedResponsesText) },
	}
	upstream.install(t)

	var events []string
	err := CallKiroAPIContext(context.Background(), account, testKiroPayload(), &KiroStreamCallback{
		OnStreamOpen: func() { events = append(events, "open") },
		OnText:       func(string, bool) { events = append(events, "text") },
	})
	if err != nil || len(events) < 2 || events[0] != "open" || events[1] != "text" {
		t.Fatalf("err=%v events=%v, want the CreateResponse stream opened before its first text", err, events)
	}
}

func TestCallKiroAPISlowSteadyStreamOutlivesIdleTimeout(t *testing.T) {
	setStreamIdleTimeout(t, 150*time.Millisecond)
	newStreamTestHandler(t, func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
		for i := 0; i < 8; i++ {
			_, _ = w.Write(awsEventStreamFrame(t, "assistantResponseEvent", map[string]interface{}{"content": "x"}))
			w.(http.Flusher).Flush()
			time.Sleep(50 * time.Millisecond)
		}
		_, _ = w.Write(meteringFrame(t))
	})

	var text string
	err := CallKiroAPIContext(context.Background(), testAccount(t), testKiroPayload(), &KiroStreamCallback{OnText: func(s string, _ bool) { text += s }})
	if err != nil || text != "xxxxxxxx" {
		t.Fatalf("a stream longer than the idle timeout but never silent must finish; err=%v text=%q", err, text)
	}
}
