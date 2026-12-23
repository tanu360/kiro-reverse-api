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
		{errors.New("HTTP 403 from Kiro IDE: forbidden"), true},
		{errors.New("refresh failed: 400 invalid_grant"), true},
	} {
		if got := isAuthError(tc.err); got != tc.want {
			t.Errorf("isAuthError(%v) = %v, want %v", tc.err, got, tc.want)
		}
	}
}
