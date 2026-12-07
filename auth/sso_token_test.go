package auth

import (
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
)

// ssoTokenTransport answers the SSO token import's AWS calls by path; a path
// missing from answers gets 200 {}.
type ssoTokenTransport struct{ answers map[string]int }

func (s ssoTokenTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	status, ok := s.answers[req.URL.Path]
	if !ok {
		status = http.StatusOK
	}
	body := `{"clientId":"c","clientSecret":"s","deviceCode":"d","userCode":"u","interval":1}`
	if status != http.StatusOK {
		body = `{"message":"no"}`
	}
	return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body)), Header: make(http.Header), Request: req}, nil
}

func TestImportFromSsoTokenCodesEachStep(t *testing.T) {
	cases := []struct {
		name   string
		path   string
		code   string
		detail string
	}{
		{"client registration", "/client/register", CodeSSORegisterFailed, `HTTP 500: {"message":"no"}`},
		{"device authorization", "/device_authorization", CodeSSORegisterFailed, `HTTP 500: {"message":"no"}`},
		{"the bearer token", "/token/whoAmI", CodeSSOTokenRejected, "HTTP 500"},
		{"the device session", "/session/device", CodeSSOTokenFlowFailed, `HTTP 500: {"message":"no"}`},
		{"the user code", "/device_authorization/accept_user_code", CodeSSOTokenFlowFailed, `HTTP 500: {"message":"no"}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			client := &http.Client{Transport: ssoTokenTransport{answers: map[string]int{tc.path: http.StatusInternalServerError}}}
			old := SetGlobalAuthClientForTest(client)
			t.Cleanup(func() { SetGlobalAuthClientForTest(old) })

			_, _, _, _, _, err := ImportFromSsoToken("bearer", "us-east-1")
			var flowErr *FlowError
			if !errors.As(err, &flowErr) {
				t.Fatalf("err = %v, want a FlowError", err)
			}
			if flowErr.Code != tc.code || flowErr.Detail != tc.detail {
				t.Fatalf("code = %q detail = %q, want %q %q", flowErr.Code, flowErr.Detail, tc.code, tc.detail)
			}
		})
	}
}
