package proxy

import (
	"context"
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
		"web search":      fmt.Errorf("MCP HTTP 429: %s", kiroSuspendedBody),
		"usage":           fmt.Errorf("GetUsageLimits: HTTP 429: %s", kiroSuspendedBody),
		"CreateResponse":  responsesHTTPFailure(http.StatusTooManyRequests, http.Header{}, []byte(inBody), time.Now()),
		"response.failed": responsesStreamFailure(map[string]interface{}{"code": "TEMPORARILY_SUSPENDED", "type": "too_many_requests", "message": "Suspended"}),
		"exception frame": upstreamEventStreamError("exception", map[string]string{":exception-type": "ValidationException"}, map[string]interface{}{"message": kiroSuspendedBody}),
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
