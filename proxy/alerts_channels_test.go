package proxy

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"kiro-proxy/config"
)

type recordedAlert struct {
	path   string
	header http.Header
	body   []byte
}

// alertReceiver is a local endpoint that records every request and answers
// with the statuses in plan, then 200.
func alertReceiver(t *testing.T, plan ...int) (*httptest.Server, func() []recordedAlert) {
	t.Helper()
	var mu sync.Mutex
	var got []recordedAlert
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		mu.Lock()
		n := len(got)
		got = append(got, recordedAlert{path: r.URL.Path, header: r.Header.Clone(), body: body})
		mu.Unlock()
		if n < len(plan) {
			if plan[n] == http.StatusTooManyRequests {
				w.Header().Set("Retry-After", "0.05")
			}
			w.WriteHeader(plan[n])
			_, _ = w.Write([]byte(`{"error":"nope"}`))
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	t.Cleanup(srv.Close)
	return srv, func() []recordedAlert {
		mu.Lock()
		defer mu.Unlock()
		return append([]recordedAlert(nil), got...)
	}
}

func fastAlertRetries(t *testing.T) {
	t.Helper()
	backoff, timeout, retryCap := alertBackoff, alertAttemptTimeout, alertMaxRetryAfter
	alertBackoff = []time.Duration{time.Millisecond, time.Millisecond, time.Millisecond}
	alertAttemptTimeout = 2 * time.Second
	alertMaxRetryAfter = 30 * time.Second
	t.Cleanup(func() { alertBackoff, alertAttemptTimeout, alertMaxRetryAfter = backoff, timeout, retryCap })
}

func TestAlertChannelPayloads(t *testing.T) {
	srv, received := alertReceiver(t)
	base := telegramAPIBase
	telegramAPIBase = srv.URL
	t.Cleanup(func() { telegramAPIBase = base })
	msg := bannedMessage(config.Account{ID: "a1", Email: "a<1>@example.test", BanReason: "suspended & gone", BanTime: 1000}, 1000)
	client := srv.Client()
	ctx := context.Background()

	channels := []config.AlertChannel{
		{ID: "w", Type: config.AlertChannelWebhook, URL: srv.URL + "/hook", Secret: "s3cret"},
		{ID: "t", Type: config.AlertChannelTelegram, BotToken: "123456:AbC-dEf", ChatID: "-1001"},
		{ID: "d", Type: config.AlertChannelDiscord, URL: srv.URL + "/api/webhooks/1/tok"},
		{ID: "s", Type: config.AlertChannelSlack, URL: srv.URL + "/services/T/B/X"},
	}
	for _, ch := range channels {
		if r := sendAlert(ctx, client, ch, msg, 0); !r.OK || r.Attempts != 1 || r.Status != 200 {
			t.Fatalf("%s: %+v", ch.Type, r)
		}
	}
	got := received()
	if len(got) != 4 {
		t.Fatalf("received %d requests", len(got))
	}

	hook := got[0]
	var payload alertMessage
	if err := json.Unmarshal(hook.body, &payload); err != nil || payload.Event != alertEventAccountBanned || payload.Title == "" || payload.Data["accountId"] != "a1" {
		t.Fatalf("webhook body = %s (%v)", hook.body, err)
	}
	mac := hmac.New(sha256.New, []byte("s3cret"))
	mac.Write(hook.body)
	if want := "sha256=" + hex.EncodeToString(mac.Sum(nil)); hook.header.Get(alertSignatureHeader) != want {
		t.Fatalf("signature = %q, want %q", hook.header.Get(alertSignatureHeader), want)
	}
	if hook.header.Get("Content-Type") != "application/json" || hook.header.Get("X-Kiro-Proxy-Event") != alertEventAccountBanned {
		t.Fatalf("webhook headers = %v", hook.header)
	}

	tg := got[1]
	var tgBody struct {
		ChatID  string `json:"chat_id"`
		Text    string `json:"text"`
		Preview bool   `json:"disable_web_page_preview"`
	}
	if err := json.Unmarshal(tg.body, &tgBody); err != nil || tg.path != "/bot123456:AbC-dEf/sendMessage" || tgBody.ChatID != "-1001" || !tgBody.Preview {
		t.Fatalf("telegram = %s %s (%v)", tg.path, tg.body, err)
	}
	if !strings.Contains(tgBody.Text, "Account banned") || !strings.Contains(tgBody.Text, "a<1>@example.test") {
		t.Fatalf("telegram text = %q", tgBody.Text)
	}
	if strings.Contains(string(tg.body), "parse_mode") {
		t.Fatal("telegram must send plain text")
	}

	var dc struct {
		Content  string `json:"content"`
		Mentions struct {
			Parse []string `json:"parse"`
		} `json:"allowed_mentions"`
	}
	if err := json.Unmarshal(got[2].body, &dc); err != nil || !strings.Contains(dc.Content, "Account banned") || dc.Mentions.Parse == nil || len(dc.Mentions.Parse) != 0 {
		t.Fatalf("discord = %s (%v)", got[2].body, err)
	}

	var sl struct {
		Text string `json:"text"`
	}
	if err := json.Unmarshal(got[3].body, &sl); err != nil || !strings.Contains(sl.Text, "a&lt;1&gt;@example.test") || !strings.Contains(sl.Text, "suspended &amp; gone") {
		t.Fatalf("slack = %s (%v)", got[3].body, err)
	}
}

func TestAlertTextIsCapped(t *testing.T) {
	text := alertText(alertMessage{Title: "T", Text: strings.Repeat("é", 5000)})
	if n := len([]rune(text)); n != alertTextLimit {
		t.Fatalf("text has %d characters", n)
	}
}

func TestAlertRetryPolicy(t *testing.T) {
	fastAlertRetries(t)
	ctx := context.Background()
	msg := testAlertMessage(1)

	for _, tc := range []struct {
		name     string
		plan     []int
		ok       bool
		attempts int
		status   int
	}{
		{"server error then ok", []int{500}, true, 2, 200},
		{"bad request is final", []int{400}, false, 1, 400},
		{"not found is final", []int{404}, false, 1, 404},
		{"always unavailable", []int{503, 503, 503, 503, 503}, false, 4, 503},
		{"three failures then ok", []int{502, 500, 503}, true, 4, 200},
	} {
		srv, received := alertReceiver(t, tc.plan...)
		ch := config.AlertChannel{ID: "w", Type: config.AlertChannelWebhook, URL: srv.URL + "/hook"}
		r := sendAlert(ctx, srv.Client(), ch, msg, alertRetries)
		if r.OK != tc.ok || r.Attempts != tc.attempts || r.Status != tc.status || len(received()) != tc.attempts {
			t.Fatalf("%s: %+v (received %d)", tc.name, r, len(received()))
		}
		if !tc.ok && !strings.Contains(r.Error, "HTTP ") {
			t.Fatalf("%s: error = %q", tc.name, r.Error)
		}
		if tc.ok && r.Error != "" {
			t.Fatalf("%s: success kept error %q", tc.name, r.Error)
		}
	}

	// 429: the Retry-After (50 ms) is waited out, not the 1 ms backoff.
	srv, _ := alertReceiver(t, http.StatusTooManyRequests)
	start := time.Now()
	r := sendAlert(ctx, srv.Client(), config.AlertChannel{Type: config.AlertChannelDiscord, URL: srv.URL + "/x"}, msg, alertRetries)
	if !r.OK || r.Attempts != 2 || time.Since(start) < 50*time.Millisecond {
		t.Fatalf("429: %+v after %v", r, time.Since(start))
	}

	// No server at all: a network error is retried, and has no status.
	gone := httptest.NewServer(http.NotFoundHandler())
	addr := gone.URL
	gone.Close()
	r = sendAlert(ctx, http.DefaultClient, config.AlertChannel{Type: config.AlertChannelSlack, URL: addr + "/services/x"}, msg, alertRetries)
	if r.OK || r.Attempts != 4 || r.Status != 0 || r.Error == "" {
		t.Fatalf("network: %+v", r)
	}
	// The test button's policy: one attempt.
	r = sendAlert(ctx, http.DefaultClient, config.AlertChannel{Type: config.AlertChannelSlack, URL: addr + "/services/x"}, msg, 0)
	if r.Attempts != 1 {
		t.Fatalf("no retries: %+v", r)
	}
}

func TestParseRetryAfter(t *testing.T) {
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		in   string
		want time.Duration
	}{
		{"", 0}, {"2", 2 * time.Second}, {"0.5", 500 * time.Millisecond}, {"junk", 0}, {"-1", 0},
		{now.Add(3 * time.Second).Format(http.TimeFormat), 3 * time.Second},
	} {
		if got := parseRetryAfter(tc.in, now); got != tc.want {
			t.Errorf("parseRetryAfter(%q) = %v, want %v", tc.in, got, tc.want)
		}
	}
}

func TestAlertAttemptTimeout(t *testing.T) {
	fastAlertRetries(t)
	alertAttemptTimeout = 50 * time.Millisecond
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		//! Draining the body lets the server notice the client hang up and cancel r.Context().
		_, _ = io.Copy(io.Discard, r.Body)
		select {
		case <-r.Context().Done():
		case <-time.After(2 * time.Second):
		}
	}))
	defer srv.Close()
	ch := config.AlertChannel{Type: config.AlertChannelWebhook, URL: srv.URL + "/slow"}
	start := time.Now()
	r := sendAlert(context.Background(), srv.Client(), ch, testAlertMessage(1), 1)
	if r.OK || r.Attempts != 2 || hits.Load() != 2 || !strings.Contains(r.Error, "timed out") || r.ErrorCode != alertErrTimeout {
		t.Fatalf("timeout: %+v (hits %d)", r, hits.Load())
	}
	if elapsed := time.Since(start); elapsed > time.Second {
		t.Fatalf("two 50 ms attempts took %v", elapsed)
	}

	//! A cancelled send (shutdown) stops without waiting for the remaining retries.
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if r := sendAlert(ctx, srv.Client(), ch, testAlertMessage(1), alertRetries); r.Attempts != 1 {
		t.Fatalf("cancelled: %+v", r)
	}
}

func TestAlertErrorsNeverContainSecrets(t *testing.T) {
	fastAlertRetries(t)
	// A receiver that echoes the request path and body back in its error.
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte("bad " + r.URL.String() + " " + r.Header.Get(alertSignatureHeader) + " " + string(body)))
	}))
	defer srv.Close()
	base := telegramAPIBase
	telegramAPIBase = srv.URL
	t.Cleanup(func() { telegramAPIBase = base })

	gone := httptest.NewServer(http.NotFoundHandler())
	goneURL := gone.URL
	gone.Close()

	const token = "987654:SECRET-token_value"
	cases := []config.AlertChannel{
		{Type: config.AlertChannelTelegram, BotToken: token, ChatID: "1"},
		{Type: config.AlertChannelDiscord, URL: srv.URL + "/api/webhooks/42/discord-secret-path"},
		{Type: config.AlertChannelSlack, URL: srv.URL + "/services/T000/B000/slack-secret-path?token=q-secret"},
		{Type: config.AlertChannelWebhook, URL: srv.URL + "/hook/webhook-secret-path", Secret: "signing-secret"},
		{Type: config.AlertChannelLark, URL: srv.URL + "/open-apis/bot/v2/hook/lark-secret-token", Secret: "lark-sign-secret"},
		{Type: config.AlertChannelDiscord, URL: goneURL + "/api/webhooks/42/discord-secret-path"},
	}
	secrets := []string{token, "SECRET-token_value", "discord-secret-path", "slack-secret-path", "q-secret", "webhook-secret-path", "signing-secret", "lark-secret-token", "lark-sign-secret"}
	for i, ch := range cases {
		r := sendAlert(context.Background(), http.DefaultClient, ch, testAlertMessage(1), 0)
		if r.OK || r.Error == "" || r.ErrorDetail == "" {
			t.Fatalf("case %d: %+v", i, r)
		}
		//! The last channel's host is gone: no answer, so a network failure; the others answer 400.
		want := alertErrHTTP
		if i == len(cases)-1 {
			want = alertErrNetwork
		}
		if r.ErrorCode != want {
			t.Fatalf("case %d: code %q, want %q", i, r.ErrorCode, want)
		}
		for _, secret := range secrets {
			if strings.Contains(r.Error, secret) || strings.Contains(r.ErrorDetail, secret) {
				t.Fatalf("case %d leaked %q: %q / %q", i, secret, r.Error, r.ErrorDetail)
			}
		}
	}

	// A *url.Error repeats the URL; the scrub unwraps it.
	urlErr := &url.Error{Op: "Post", URL: "https://api.telegram.org/bot" + token + "/sendMessage", Err: errors.New("dial tcp: connection refused")}
	got := scrubAlertError(urlErr, config.AlertChannel{Type: config.AlertChannelTelegram, BotToken: token})
	if strings.Contains(got, token) || strings.Contains(got, "api.telegram.org") || got != "dial tcp: connection refused" {
		t.Fatalf("scrubbed = %q", got)
	}
}

func TestAlertErrorBodyScrubbedBeforeItIsCut(t *testing.T) {
	fastAlertRetries(t)
	const secretPath = "/hook/s3cr3t-path-token-abcdef"
	var pad atomic.Value
	// A receiver whose error page repeats the request path after some padding.
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(pad.Load().(string) + r.URL.Path + " not found"))
	}))
	defer srv.Close()
	ch := config.AlertChannel{Type: config.AlertChannelWebhook, URL: srv.URL + secretPath}

	for name, padding := range map[string]string{
		//! The secret starts inside the first 200 bytes and ends past them: the old cut kept its start.
		"across the display cut": strings.Repeat("x", 185),
		//! Whitespace trims away, so a secret cut at the read limit would lead the error text.
		"across the read limit": strings.Repeat(" ", alertErrorBodyLimit-10),
	} {
		pad.Store(padding)
		r := sendAlert(context.Background(), srv.Client(), ch, testAlertMessage(1), 0)
		if r.OK || r.Status != http.StatusBadRequest {
			t.Fatalf("%s: %+v", name, r)
		}
		for _, part := range []string{"s3cr3t", "/hook/s", "/hook"} {
			if strings.Contains(r.Error, part) {
				t.Fatalf("%s: error keeps %q: %q", name, part, r.Error)
			}
		}
		if len(r.Error) > alertErrorTextLimit+len("…") {
			t.Fatalf("%s: error not cut: %d bytes", name, len(r.Error))
		}
	}
}

func TestAlertTargetHint(t *testing.T) {
	for _, tc := range []struct {
		ch   config.AlertChannel
		want string
	}{
		{config.AlertChannel{Type: config.AlertChannelDiscord, URL: "https://discord.com/api/webhooks/1/tok"}, "https://discord.com/…"},
		{config.AlertChannel{Type: config.AlertChannelWebhook, URL: "https://user:pw@hooks.example.test:8443/x?y=z"}, "https://hooks.example.test:8443/…"},
		{config.AlertChannel{Type: config.AlertChannelTelegram, BotToken: "123:abc"}, "bot 123"},
		{config.AlertChannel{Type: config.AlertChannelTelegram, BotToken: "nocolon"}, ""},
	} {
		if got := alertTargetHint(tc.ch); got != tc.want {
			t.Errorf("hint(%+v) = %q, want %q", tc.ch, got, tc.want)
		}
	}
}

// larkReceiver answers every request HTTP 200 with the bodies in plan, then
// {"code":0}, as Lark does.
func larkReceiver(t *testing.T, plan ...string) (*httptest.Server, func() []recordedAlert) {
	t.Helper()
	var mu sync.Mutex
	var got []recordedAlert
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		mu.Lock()
		n := len(got)
		got = append(got, recordedAlert{path: r.URL.Path, header: r.Header.Clone(), body: body})
		mu.Unlock()
		if n < len(plan) {
			_, _ = w.Write([]byte(plan[n]))
			return
		}
		_, _ = w.Write([]byte(`{"code":0,"msg":"success","data":{}}`))
	}))
	t.Cleanup(srv.Close)
	return srv, func() []recordedAlert {
		mu.Lock()
		defer mu.Unlock()
		return append([]recordedAlert(nil), got...)
	}
}

func TestLarkSignature(t *testing.T) {
	// Computed apart from this code: base64(HMAC-SHA256(key "1599360473\ns3cret", message "")).
	p := larkPayload(testAlertMessage(1), "s3cret", 1599360473)
	if p["timestamp"] != "1599360473" || p["sign"] != "QQHOl6fWr0/7EF26jw8goDL6Cc0vHLHZYLDituMJB4s=" {
		t.Fatalf("timestamp=%v sign=%v", p["timestamp"], p["sign"])
	}
}

func TestLarkCardPayload(t *testing.T) {
	srv, received := larkReceiver(t)
	acc := config.Account{ID: "a1", Email: `<at id=all></at>**x**@example.test`, BanReason: "[link](https://evil.test) & ~gone~", BanTime: 1000}
	ch := config.AlertChannel{ID: "l", Type: config.AlertChannelLark, URL: srv.URL + "/open-apis/bot/v2/hook/tok", Secret: "s3cret"}
	before := time.Now().Unix()
	if r := sendAlert(context.Background(), srv.Client(), ch, bannedMessage(acc, 1000), 0); !r.OK || r.Attempts != 1 {
		t.Fatalf("send: %+v", r)
	}
	got := received()
	if len(got) != 1 || got[0].header.Get("Content-Type") != "application/json" {
		t.Fatalf("requests = %+v", got)
	}
	var body struct {
		Timestamp string `json:"timestamp"`
		Sign      string `json:"sign"`
		MsgType   string `json:"msg_type"`
		Card      struct {
			Schema string `json:"schema"`
			Header struct {
				Title struct {
					Tag     string `json:"tag"`
					Content string `json:"content"`
				} `json:"title"`
				Template string `json:"template"`
			} `json:"header"`
			Body struct {
				Elements []struct {
					Tag     string `json:"tag"`
					Content string `json:"content"`
				} `json:"elements"`
			} `json:"body"`
		} `json:"card"`
	}
	if err := json.Unmarshal(got[0].body, &body); err != nil {
		t.Fatalf("body %s: %v", got[0].body, err)
	}
	//! The timestamp is the send time, not the event's: Lark rejects one more than an hour off.
	ts, _ := strconv.ParseInt(body.Timestamp, 10, 64)
	if ts < before || ts > time.Now().Unix() {
		t.Fatalf("timestamp = %q", body.Timestamp)
	}
	if want := larkPayload(testAlertMessage(1), "s3cret", ts)["sign"]; body.Sign != want {
		t.Fatalf("sign = %q, want %q", body.Sign, want)
	}
	if body.MsgType != "interactive" || body.Card.Schema != "2.0" || body.Card.Header.Template != "red" ||
		body.Card.Header.Title.Tag != "plain_text" || body.Card.Header.Title.Content != "[Kiro Proxy] Account banned" {
		t.Fatalf("card = %s", got[0].body)
	}
	if len(body.Card.Body.Elements) != 1 || body.Card.Body.Elements[0].Tag != "markdown" {
		t.Fatalf("elements = %+v", body.Card.Body.Elements)
	}
	text := body.Card.Body.Elements[0].Content
	for _, raw := range []string{"<", ">", "*", "[", "]", "(", "~", "https://"} {
		if strings.Contains(text, raw) {
			t.Fatalf("markdown keeps %q unescaped: %q", raw, text)
		}
	}
	if !strings.Contains(text, "&#60;at id=all&#62;") || !strings.Contains(text, "&#38;") {
		t.Fatalf("markdown = %q", text)
	}
}

func TestLarkTemplateFollowsSeverity(t *testing.T) {
	for severity, want := range map[string]string{"critical": "red", "warning": "orange", "info": "blue", "": "blue"} {
		if got := larkTemplate(severity); got != want {
			t.Errorf("larkTemplate(%q) = %q, want %q", severity, got, want)
		}
	}
	// A message with no text sends a card with no elements, not an empty markdown block.
	card := larkPayload(alertMessage{Title: "T"}, "s", 1)["card"].(map[string]any)
	if elements := card["body"].(map[string]any)["elements"].([]any); len(elements) != 0 {
		t.Fatalf("elements = %v", elements)
	}
}

func TestLarkRejectionsInA200(t *testing.T) {
	fastAlertRetries(t)
	ctx := context.Background()
	for _, tc := range []struct {
		name     string
		plan     []string
		ok       bool
		attempts int
		code     string
		detail   string
	}{
		{"success", nil, true, 1, "", ""},
		{"bad signature is final", []string{`{"code":19021,"msg":"sign match fail or timestamp is not within one hour from current time"}`}, false, 1, alertErrSignature, "19021: sign match fail"},
		{"bad request is final", []string{`{"code":9499,"msg":"Bad Request"}`}, false, 1, alertErrRejected, "9499: Bad Request"},
		{"keyword missing is final", []string{`{"code":19024,"msg":"Key Words Not Found"}`}, false, 1, alertErrRejected, "19024"},
		{"flow limit is retried", []string{`{"code":11232,"msg":"frequency limited"}`}, true, 2, "", ""},
		{"flow limit every time", []string{`{"code":11232}`, `{"code":11232}`, `{"code":11232}`, `{"code":11232}`}, false, 4, alertErrRejected, "11232"},
		{"not JSON counts as sent", []string{`ok`}, true, 1, "", ""},
	} {
		srv, received := larkReceiver(t, tc.plan...)
		ch := config.AlertChannel{Type: config.AlertChannelLark, URL: srv.URL + "/open-apis/bot/v2/hook/tok", Secret: "s"}
		r := sendAlert(ctx, srv.Client(), ch, testAlertMessage(1), alertRetries)
		if r.OK != tc.ok || r.Attempts != tc.attempts || len(received()) != tc.attempts || r.ErrorCode != tc.code || !strings.Contains(r.ErrorDetail, tc.detail) {
			t.Fatalf("%s: %+v (received %d)", tc.name, r, len(received()))
		}
		if r.Status != http.StatusOK {
			t.Fatalf("%s: status %d", tc.name, r.Status)
		}
	}

	// Only Lark reads the body: a webhook that answers 200 with a code was still delivered.
	srv, _ := larkReceiver(t, `{"code":19021}`)
	if r := sendAlert(ctx, srv.Client(), config.AlertChannel{Type: config.AlertChannelWebhook, URL: srv.URL}, testAlertMessage(1), 0); !r.OK {
		t.Fatalf("webhook: %+v", r)
	}
}

func TestLarkRejectionScrubsSecrets(t *testing.T) {
	const token, secret = "LARK-TOKEN-abcdef", "LARK-SECRET-xyz"
	srv, _ := larkReceiver(t, `{"code":9499,"msg":"bad hook `+token+` with `+secret+`"}`)
	ch := config.AlertChannel{Type: config.AlertChannelLark, URL: srv.URL + "/open-apis/bot/v2/hook/" + token, Secret: secret}
	r := sendAlert(context.Background(), srv.Client(), ch, testAlertMessage(1), 0)
	if r.OK || r.ErrorCode != alertErrRejected {
		t.Fatalf("send: %+v", r)
	}
	for _, s := range []string{token, secret} {
		if strings.Contains(r.Error, s) || strings.Contains(r.ErrorDetail, s) {
			t.Fatalf("leaked %q: %q / %q", s, r.Error, r.ErrorDetail)
		}
	}
}
