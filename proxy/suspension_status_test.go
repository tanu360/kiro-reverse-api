package proxy

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"kiro-proxy/config"
)

// Kiro can send a suspension with any status. Read as a throttle, a 429 put the account back
// in rotation after a short cooldown, and a 400 ended the request as the client's mistake.
func TestSuspensionWinsAtAnyStatus(t *testing.T) {
	for _, status := range []int{http.StatusBadRequest, http.StatusPaymentRequired, http.StatusForbidden, http.StatusLocked, http.StatusTooManyRequests, http.StatusInternalServerError} {
		t.Run(fmt.Sprint(status), func(t *testing.T) {
			var calls []string
			suspended := ""
			h := newAttemptChainHandler(t, 3, func(w http.ResponseWriter, r *http.Request) {
				account := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer token-")
				calls = append(calls, account)
				if suspended == "" {
					suspended = account
				}
				if account == suspended {
					writeKiroAnswer(w, status, kiroSuspendedBody)
					return
				}
				writeFrames(w, answerFrame(t, "answered"), meteringFrame(t))
			})
			if err := config.UpdateEndpointFallback(true); err != nil {
				t.Fatal(err)
			}
			rec := httptest.NewRecorder()
			h.handleClaudeNonStream(rec, withRequestTrace(httptest.NewRequest(http.MethodPost, "/v1/messages", nil), requestEndpointClaude), testKiroPayload(), "claude-sonnet-4.5", false, claudeThinkingResponseOptions{}, 1, nil, nil)
			if rec.Code != http.StatusOK || len(calls) != 2 || calls[0] == calls[1] {
				t.Fatalf("status %d, upstream calls %v; want one call to each account and an answer: %s", rec.Code, calls, rec.Body)
			}
			if acc := storedAccountForTest(t, suspended); acc.Enabled || acc.BanReason != banReasonSuspended {
				t.Fatalf("enabled=%v reason=%q, want a suspension ban", acc.Enabled, acc.BanReason)
			}
			attempts := lastRecordedAttempts(t)
			if len(attempts) != 2 || attempts[0].ErrorType != "suspended" {
				t.Fatalf("attempts = %+v, want the first one typed suspended", attempts)
			}
		})
	}
}

func TestSuspensionAs429IsNoThrottleElsewhere(t *testing.T) {
	inBody := strings.NewReplacer("{", `{"error":{"message":"x"},`).Replace(kiroSuspendedBody)
	for name, err := range map[string]error{
		"web search":      fmt.Errorf("MCP %w", &kiroHTTPError{status: 429, body: kiroSuspendedBody}),
		"usage":           fmt.Errorf("GetUsageLimits: %w", &kiroHTTPError{status: 429, body: kiroSuspendedBody}),
		"CreateResponse":  responsesHTTPFailure(http.StatusTooManyRequests, http.Header{}, []byte(inBody), time.Now()),
		"response.failed": responsesStreamFailure(map[string]interface{}{"code": "TEMPORARILY_SUSPENDED", "type": "too_many_requests", "message": "Suspended"}),
		"reason in error": responsesHTTPFailure(http.StatusTooManyRequests, http.Header{}, []byte(`{"error":{"message":"x","code":"rate_limit_exceeded","reason":"TEMPORARILY_SUSPENDED"}}`), time.Now()),
		"exception frame": upstreamEventStreamError("exception", map[string]string{":exception-type": "ThrottlingException"}, map[string]interface{}{"message": "x", "reason": "TEMPORARILY_SUSPENDED"}),
	} {
		h := newStreamTestHandler(t, http.NotFound)
		acc := testAccount(t)
		h.handleAccountFailure(acc, err)
		if stored := storedAccountForTest(t, acc.ID); stored.Enabled || stored.BanReason != banReasonSuspended {
			t.Errorf("%s: enabled=%v reason=%q, want a suspension ban (%v)", name, stored.Enabled, stored.BanReason, err)
		}
	}
}

func TestProbeReadsASuspensionSentAs429(t *testing.T) {
	newStreamTestHandler(t, func(w http.ResponseWriter, _ *http.Request) {
		writeKiroAnswer(w, http.StatusTooManyRequests, kiroSuspendedBody)
	})
	if err := probeSuspension(context.Background(), testAccount(t)); err == nil || !strings.Contains(err.Error(), errAccountSuspended.Error()) {
		t.Fatalf("probe = %v, want a suspension", err)
	}
}

// A throttle, a quota or a proxy's own words must never ban.
func TestOnlyKiroSuspensionTextBans(t *testing.T) {
	for _, body := range []string{
		`{"message":"Too many requests, please wait before trying again.","reason":"USER_REQUEST_RATE_EXCEEDED"}`,
		`{"message":"The job was suspended because the service is busy."}`,
		`{"message":"You have reached the limit.","reason":"MONTHLY_REQUEST_COUNT"}`,
	} {
		h := newStreamTestHandler(t, func(w http.ResponseWriter, _ *http.Request) { writeKiroAnswer(w, http.StatusTooManyRequests, body) })
		acc := testAccount(t)
		err := CallKiroAPIContext(context.Background(), acc, testKiroPayload(), &KiroStreamCallback{})
		h.handleAccountFailure(acc, err)
		if stored := storedAccountForTest(t, acc.ID); !stored.Enabled {
			t.Errorf("%s disabled the account: %q", body, stored.BanReason)
		}
	}
}

// echoedSuspension is what a 400 or a stream error says when the request itself holds the words.
const echoedSuspension = `Tool "account suspended TEMPORARILY_SUSPENDED we locked your account" is not valid: {"reason":"TEMPORARILY_SUSPENDED"}`

// A client that puts Kiro's words into its request must not get accounts banned, nor have the
// request sent from one account to the next.
func TestEchoedSuspensionTextDoesNotBan(t *testing.T) {
	body, _ := json.Marshal(map[string]string{"message": echoedSuspension, "reason": "TOOL_SCHEMA_INVALID"})
	for name, tc := range map[string]struct {
		status int
		body   string
		final  bool
	}{
		"400":              {http.StatusBadRequest, string(body), true},
		"400 plain text":   {http.StatusBadRequest, echoedSuspension, true},
		"429":              {http.StatusTooManyRequests, string(body), false},
		"500":              {http.StatusInternalServerError, string(body), false},
		"400 error object": {http.StatusBadRequest, `{"error":` + string(body) + `}`, true},
	} {
		t.Run(name, func(t *testing.T) {
			accounts := map[string]bool{}
			h := newAttemptChainHandler(t, 3, func(w http.ResponseWriter, r *http.Request) {
				accounts[r.Header.Get("Authorization")] = true
				writeKiroAnswer(w, tc.status, tc.body)
			})
			rec := httptest.NewRecorder()
			h.handleClaudeNonStream(rec, withRequestTrace(httptest.NewRequest(http.MethodPost, "/v1/messages", nil), requestEndpointClaude), testKiroPayload(), "claude-sonnet-4.5", false, claudeThinkingResponseOptions{}, 1, nil, nil)
			if tc.final && (rec.Code != http.StatusBadRequest || len(accounts) != 1) {
				t.Errorf("status %d from %d accounts, want the 400 from one: %s", rec.Code, len(accounts), rec.Body)
			}
			for _, acc := range config.GetAccounts() {
				if !acc.Enabled || acc.BanStatus != "" {
					t.Errorf("%s: enabled=%v ban=%q %q", acc.ID, acc.Enabled, acc.BanStatus, acc.BanReason)
				}
			}
			for _, attempt := range lastRecordedAttempts(t) {
				if attempt.ErrorType == "suspended" {
					t.Errorf("the log calls it a suspension: %+v", attempt)
				}
			}
		})
	}
}

func TestSuspensionNeedsKirosReasonPastA403(t *testing.T) {
	echo, _ := json.Marshal(map[string]string{"message": echoedSuspension})
	for name, tc := range map[string]struct {
		err  error
		want bool
	}{
		"403 sentence, no reason":  {&kiroHTTPError{status: 403, body: `{"message":"Your User ID temporarily is suspended."}`}, true},
		"403 live answer":          {&kiroHTTPError{status: 403, body: kiroSuspendedBody}, true},
		"429 live answer":          {&kiroHTTPError{status: 429, body: kiroSuspendedBody}, true},
		"error is a string":        {&kiroHTTPError{status: 429, body: `{"error":"x","reason":"TEMPORARILY_SUSPENDED"}`}, true},
		"429 sentence, no reason":  {&kiroHTTPError{status: 429, body: string(echo)}, false},
		"403, CreateResponse":      {responsesHTTPFailure(403, http.Header{}, []byte(lockedAccountBody), time.Now()), true},
		"400 echo, CreateResponse": {responsesHTTPFailure(400, http.Header{}, echo, time.Now()), false},
		"echo in response.failed":  {responsesStreamFailure(map[string]interface{}{"code": "server_error", "message": echoedSuspension}), false},
		"echo in an exception":     {upstreamEventStreamError("exception", map[string]string{":exception-type": "ValidationException"}, map[string]interface{}{"message": echoedSuspension}), false},
		"only text":                {errors.New("HTTP 403: account suspended"), false},
	} {
		if got := isSuspensionError(tc.err); got != tc.want {
			t.Errorf("%s: suspension = %v, want %v (%v)", name, got, tc.want, tc.err)
		}
	}
	if text := upstreamEventStreamError("exception", nil, map[string]interface{}{"reason": kiroSuspendedReason}).Error(); classifyRequestError(false, 500, text) != "suspended" {
		t.Errorf("the log misses a suspension in a stream: %q", text)
	}
}

// TestWebSearchReportsASuspension: other MCP errors leave the account alone, this one ends it.
func TestWebSearchReportsASuspension(t *testing.T) {
	for body, banned := range map[string]bool{kiroSuspendedBody: true, `{"message":"no web search for this profile"}`: false} {
		h := &Handler{pool: setupHealTest(t, housekeepingAccount("acc", time.Now().Add(time.Hour).Unix()))}
		stubMCPWebSearch(t, http.StatusForbidden, body)
		if _, _, err := h.searchWebWithFailover(t.Context(), "claude-sonnet-4.5", "kiro"); err == nil {
			t.Fatal("the search worked")
		}
		if got := storedHealAccount(t, "acc"); (got.BanStatus == "BANNED") != banned {
			t.Errorf("%s: ban = %q, want banned=%v", body, got.BanStatus, banned)
		}
	}
}
