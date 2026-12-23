package proxy

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"testing"
	"time"

	"kiro-proxy/auth"
	"kiro-proxy/config"
)

// stubTokenRefresh answers every token refresh with fn and returns how many there were.
func stubTokenRefresh(t *testing.T, fn roundTripFunc) *int {
	t.Helper()
	calls := 0
	old := auth.SetGlobalAuthClientForTest(&http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		calls++
		return fn(r)
	})})
	t.Cleanup(func() { auth.SetGlobalAuthClientForTest(old) })
	return &calls
}

func housekeepingAccount(id string, expiresAt int64) config.Account {
	return config.Account{
		ID: id, Email: id + "@example.com", Enabled: true, Provider: "Google", AuthMethod: "social",
		AccessToken: "token", RefreshToken: "refresh", ExpiresAt: expiresAt, ProfileArn: banWriteProfileArn,
	}
}

// The usage sweep read "403", "401", "invalid" or "expired" anywhere in an answer as a dead
// token, so a version gate, a rejected request or a request ID banned a healthy account.
func TestUsageAnswerBansOnlyForAnAuthStatus(t *testing.T) {
	for name, tc := range map[string]struct {
		status int
		body   string
		auth   bool
	}{
		"version gate":       {403, `{"message":"This version of Kiro is no longer supported.","reason":"FEATURE_NOT_SUPPORTED"}`, false},
		"invalid in a 400":   {400, `{"message":"The request is invalid."}`, false},
		"forbidden in a 400": {400, `{"message":"profile is forbidden here"}`, false},
		"401 in an ID":       {500, `{"message":"Internal error","requestId":"a401-403"}`, false},
		"expired in a 500":   {500, `{"message":"token expired upstream"}`, false},
		"dead token 401":     {401, `{"message":"The bearer token included in the request is invalid."}`, true},
		"dead token 403":     {403, `{"message":"The bearer token included in the request is invalid."}`, true},
	} {
		t.Run(name, func(t *testing.T) {
			p := setupHealTest(t, housekeepingAccount("sweep", time.Now().Add(24*time.Hour).Unix()), housekeepingAccount("row", time.Now().Add(24*time.Hour).Unix()))
			h := &Handler{pool: p}
			stubRestTransport(t, func(*http.Request) (*http.Response, error) { return jsonResponse(tc.status, tc.body), nil })
			refreshes := stubTokenRefresh(t, func(*http.Request) (*http.Response, error) {
				return jsonResponse(http.StatusServiceUnavailable, "down"), nil
			})

			sweep := storedHealAccount(t, "sweep")
			if _, err := RefreshAccountInfo(&sweep); err == nil {
				t.Fatal("usage check succeeded")
			}
			row := storedHealAccount(t, "row")
			if _, _, err := h.refreshAccountNow(context.Background(), &row); err == nil {
				t.Fatal("row refresh succeeded")
			}

			for _, id := range []string{"sweep", "row"} {
				got := storedHealAccount(t, id)
				if banned := got.BanStatus == "BANNED" && got.BanReason == banReasonAuthFailed; banned != tc.auth || got.Enabled == tc.auth {
					t.Errorf("%s: enabled=%v ban=%q reason=%q, want banned=%v", id, got.Enabled, got.BanStatus, got.BanReason, tc.auth)
				}
			}
			if forced := *refreshes > 0; forced != tc.auth {
				t.Errorf("forced token refreshes = %d, want one only for a dead token", *refreshes)
			}
		})
	}
}

// The words of a rejected web search or usage call are not a verdict on the account either.
func TestAuthErrorIsReadFromTheStatusOfAnAnswer(t *testing.T) {
	for _, tc := range []struct {
		err  error
		want bool
	}{
		{fmt.Errorf("MCP %w", &kiroHTTPError{status: 400, body: `query "HTTP 403 forbidden" rejected`}), false},
		{fmt.Errorf("MCP %w", &kiroHTTPError{status: 403, body: "no"}), true},
		{&kiroHTTPError{status: 403, body: "FEATURE_NOT_SUPPORTED"}, false},
		{&kiroHTTPError{status: 403, body: "<html>403 Forbidden</html>"}, false},
		{&kiroHTTPError{status: 403, body: `{"message":"The bearer token included in the request is invalid."}`, from: "Kiro IDE"}, true},
		{&kiroHTTPError{status: 500, body: `{"message":"upstream said Unauthorized"}`, from: "Kiro IDE"}, false},
		{fmt.Errorf("%w: InternalServerException: tool check_unauthorized_access failed", errKiroEventStreamUpstream), false},
		{responsesStreamFailure(map[string]interface{}{"code": "invalid_value", "message": "unknown tool forbidden_words_check"}), false},
		{&auth.RefreshError{Status: 400, Body: `{"error":"invalid_grant"}`}, true},
	} {
		if got := isAuthError(tc.err); got != tc.want {
			t.Errorf("isAuthError(%v) = %v, want %v", tc.err, got, tc.want)
		}
	}
}

// Nor do the words "quota" or 429 make an answer with another status a throttle.
func TestQuotaErrorIsReadFromTheStatusOfAnAnswer(t *testing.T) {
	for _, tc := range []struct {
		err  error
		want bool
	}{
		{&kiroHTTPError{status: 500, body: "the quota service failed"}, false},
		{&auth.RefreshError{Status: 500, Body: `{"requestId":"a-429-b"}`}, false},
		{&auth.RefreshError{Status: 429, Body: "slow down"}, true},
		{&kiroHTTPError{status: 429, body: "Too many requests"}, true},
		{&kiroHTTPError{status: 402, body: `{"reason":"MONTHLY_REQUEST_COUNT"}`}, true},
		{&upstreamQuotaError{message: "HTTP 429 from Kiro IDE: Too many requests", throttled: true}, true},
	} {
		if got := isQuotaError(tc.err); got != tc.want {
			t.Errorf("isQuotaError(%v) = %v, want %v", tc.err, got, tc.want)
		}
	}
}

// A dead refresh token found by the usage sweep, a row refresh or a model refresh was only
// logged, so the account went on showing as active until a client request failed on it.
func TestDeadRefreshTokenIsRecordedByEveryRefresh(t *testing.T) {
	expired := time.Now().Add(-time.Hour).Unix()
	paths := map[string]func(h *Handler, ctx context.Context, account *config.Account){
		"usage sweep":   func(h *Handler, _ context.Context, _ *config.Account) { h.refreshAllAccounts(30 * time.Minute) },
		"row refresh":   func(h *Handler, ctx context.Context, a *config.Account) { _, _, _ = h.refreshAccountNow(ctx, a) },
		"model refresh": func(h *Handler, _ context.Context, a *config.Account) { _ = h.fetchAndCacheAccountModels(a) },
	}
	for name, run := range paths {
		for _, tc := range []struct {
			name   string
			status int
			body   string
			banned bool
		}{
			{"invalid_grant", 400, `{"error":"invalid_grant"}`, true},
			{"bad credentials", 401, `{"message":"Bad credentials"}`, true},
			{"unauthorized client", 400, `{"error":"invalid_client"}`, false},
			{"firewall page", 403, "<html><title>403 Forbidden</title></html>", false},
			{"server error", 503, "down", false},
		} {
			t.Run(name+"/"+tc.name, func(t *testing.T) {
				h := &Handler{pool: setupHealTest(t, housekeepingAccount("acc", expired))}
				stubRestTransport(t, func(*http.Request) (*http.Response, error) {
					t.Error("asked Kiro with a token that could not be refreshed")
					return jsonResponse(500, ""), nil
				})
				stubTokenRefresh(t, func(*http.Request) (*http.Response, error) { return jsonResponse(tc.status, tc.body), nil })
				account := storedHealAccount(t, "acc")

				run(h, context.Background(), &account)

				got := storedHealAccount(t, "acc")
				if banned := got.BanStatus == "BANNED" && got.BanReason == banReasonAuthFailed; banned != tc.banned || got.Enabled == tc.banned {
					t.Fatalf("enabled=%v ban=%q reason=%q, want banned=%v", got.Enabled, got.BanStatus, got.BanReason, tc.banned)
				}
			})
		}
	}
}

// An admin who closes the page mid-refresh proves nothing about the account.
func TestCancelledRowRefreshLeavesTheAccountAlone(t *testing.T) {
	h := &Handler{pool: setupHealTest(t, housekeepingAccount("acc", time.Now().Add(-time.Hour).Unix()))}
	ctx, cancel := context.WithCancel(context.Background())
	stubTokenRefresh(t, func(r *http.Request) (*http.Response, error) {
		cancel()
		if err := r.Context().Err(); err != nil {
			return nil, err
		}
		//! The old refresh token is dead from here on.
		return jsonResponse(http.StatusOK, `{"accessToken":"new-access","refreshToken":"new-refresh","expiresIn":3600}`), nil
	})
	stubRestTransport(t, func(*http.Request) (*http.Response, error) { return jsonResponse(http.StatusOK, "{}"), nil })
	account := storedHealAccount(t, "acc")

	_, _, _ = h.refreshAccountNow(ctx, &account)

	if got := storedHealAccount(t, "acc"); !got.Enabled || got.BanStatus != "" {
		t.Fatalf("enabled=%v ban=%q after a cancelled refresh", got.Enabled, got.BanStatus)
	}
	if errs := h.poolStatsByID()["acc"].ErrorCount; errs != 0 {
		t.Fatalf("a cancelled refresh counted %d errors against the account", errs)
	}
	if got := storedHealAccount(t, "acc"); got.RefreshToken != "new-refresh" {
		t.Fatalf("stored refresh token %q: the rotated one was lost with the client", got.RefreshToken)
	}
}
