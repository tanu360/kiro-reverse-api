package proxy

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

const spentCredits400 = `{"__type":"com.amazon.kiro.runtimeservice#ServiceQuotaExceededException","message":"You have reached the limit.","reason":"MONTHLY_REQUEST_COUNT"}`

// Kiro CLI's request shape, which API key accounts use, gets a 400 for spent monthly credits
// where the IDE's gets a 402: the account rests and another one answers.
func TestSpentCreditsSentAs400MoveToTheNextAccount(t *testing.T) {
	for path, body := range map[string]string{
		"/v1/messages":         `{"model":"claude-sonnet-4.5","max_tokens":50,"messages":[{"role":"user","content":"hello"}]}`,
		"/v1/chat/completions": `{"model":"claude-sonnet-4.5","messages":[{"role":"user","content":"hello"}]}`,
		"/v1/responses":        `{"model":"claude-sonnet-4.5","input":"hello"}`,
	} {
		for _, stream := range []string{"false", "true"} {
			t.Run(path+" stream="+stream, func(t *testing.T) {
				spent := ""
				h := newAttemptChainHandler(t, 1, func(w http.ResponseWriter, r *http.Request) {
					token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer token-")
					if spent == "" || token == spent {
						spent = token
						http.Error(w, spentCredits400, http.StatusBadRequest)
						return
					}
					writeKiroTextResponse(t, w, "served by the second account")
				})
				rec := httptest.NewRecorder()
				h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, path, strings.NewReader(`{"stream":`+stream+`,`+body[1:])))
				if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "second account") {
					t.Fatalf("status %d, body %s", rec.Code, rec.Body.String())
				}
				if h.pool.CooldownUntil(spent).IsZero() {
					t.Fatal("the account without credits stayed in rotation")
				}
			})
		}
	}
}

// Only Kiro's own reason counts: a 400 that repeats request text says nothing about credits.
func TestA400ThatOnlyQuotesTheReasonIsTheClients(t *testing.T) {
	calls := 0
	h := newAttemptChainHandler(t, 1, func(w http.ResponseWriter, r *http.Request) {
		calls++
		http.Error(w, `{"message":"bad input: MONTHLY_REQUEST_COUNT","reason":"REQUEST_BODY_INVALID"}`, http.StatusBadRequest)
	})
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/v1/messages", strings.NewReader(`{"model":"claude-sonnet-4.5","max_tokens":50,"messages":[{"role":"user","content":"hello"}]}`)))
	if rec.Code != http.StatusBadRequest || calls != 1 {
		t.Fatalf("status %d after %d calls, want one 400: %s", rec.Code, calls, rec.Body.String())
	}
}
