package proxy

import (
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"testing"
)

// stubSignInModels answers the user lookup from the fake AWS and every model listing with
// listed; any other Kiro REST call fails.
func stubSignInModels(t *testing.T, fake *reloginFakeAWS, listed string) {
	t.Helper()
	stubRestTransport(t, func(req *http.Request) (*http.Response, error) {
		switch req.URL.Path {
		case "/getUsageLimits":
			return fake.RoundTrip(req)
		case "/ListAvailableModels":
			return jsonResponse(http.StatusOK, `{"models":[{"modelId":"`+listed+`"}]}`), nil
		}
		return nil, fmt.Errorf("Kiro REST disabled in test: %s", req.URL)
	})
}

func savedAccountID(t *testing.T, body map[string]interface{}) string {
	t.Helper()
	ref, _ := body["account"].(map[string]interface{})
	id, _ := ref["id"].(string)
	if id == "" {
		t.Fatalf("no saved account in %v", body)
	}
	return id
}

func requireListedModels(t *testing.T, h *Handler, id, want string) {
	t.Helper()
	waitForBackgroundWork()
	if got := h.pool.GetModelList(id); !slices.Contains(got, want) {
		t.Fatalf("model list of %s = %v, want it to hold %q", id, got, want)
	}
}

func TestBuilderIdSignInListsTheNewAccountsModels(t *testing.T) {
	h, fake, _ := newReloginHandler(t)
	stubSignInModels(t, fake, "claude-pro-only")
	_, body := callRelogin(t, h.apiStartBuilderIdLogin, map[string]interface{}{"region": "us-east-1"})
	sessionID, _ := body["sessionId"].(string)

	fake.access, fake.refresh = "at-device", "rt-device"
	fake.users["at-device"] = [2]string{"new@example.com", "user-new"}
	rec, body := callRelogin(t, h.apiPollBuilderIdAuth, map[string]interface{}{"sessionId": sessionID})
	if rec.Code != http.StatusOK || body["completed"] != true {
		t.Fatalf("poll status = %d, body=%s", rec.Code, rec.Body.String())
	}
	requireListedModels(t, h, savedAccountID(t, body), "claude-pro-only")
}

func TestIamSignInListsTheNewAccountsModels(t *testing.T) {
	h, fake, _ := newReloginHandler(t)
	stubSignInModels(t, fake, "claude-pro-only")
	_, body := callRelogin(t, h.apiStartIamSso, map[string]interface{}{
		"startUrl": "https://d-1.awsapps.com/start", "region": "us-east-1",
	})
	sessionID, _ := body["sessionId"].(string)
	authorize, err := url.Parse(body["authorizeUrl"].(string))
	if err != nil {
		t.Fatalf("authorize URL: %v", err)
	}

	fake.access, fake.refresh = "at-iam", "rt-iam"
	fake.users["at-iam"] = [2]string{"new@example.com", "user-new"}
	rec, body := callRelogin(t, h.apiCompleteIamSso, map[string]interface{}{
		"sessionId": sessionID, "callbackUrl": "http://127.0.0.1/oauth/callback?code=abc&state=" + authorize.Query().Get("state"),
	})
	if rec.Code != http.StatusOK || body["success"] != true {
		t.Fatalf("complete status = %d, body=%s", rec.Code, rec.Body.String())
	}
	requireListedModels(t, h, savedAccountID(t, body), "claude-pro-only")
}
