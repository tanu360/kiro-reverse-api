package proxy

import (
	"io"
	"kiro-proxy/config"
	"math"
	"net/http"
	"slices"
	"strings"
	"testing"
)

func TestResolveProfileArnReturnsCachedValueWithoutRequest(t *testing.T) {
	kiroRestHttpStore.Store(&http.Client{
		Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			t.Fatal("unexpected HTTP request for cached profile ARN")
			return nil, nil
		}),
	})
	t.Cleanup(func() { InitKiroHttpClient("") })

	account := &config.Account{ProfileArn: " arn:aws:codewhisperer:profile/test "}
	got, err := ResolveProfileArn(account)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got != "arn:aws:codewhisperer:profile/test" {
		t.Fatalf("expected trimmed cached ARN, got %q", got)
	}
}

func TestResolveProfileArnFetchesAndCachesProfile(t *testing.T) {
	configPath := tempDBPath(t)
	if err := config.Init(configPath); err != nil {
		t.Fatalf("init config: %v", err)
	}
	account := config.Account{
		ID:           "acct-1",
		Email:        "user@example.com",
		AccessToken:  "access-token",
		Region:       "us-east-1",
		UsageCurrent: 7,
	}
	if err := config.AddAccount(account); err != nil {
		t.Fatalf("add account: %v", err)
	}

	kiroRestHttpStore.Store(&http.Client{
		Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			if req.Method != http.MethodPost {
				t.Fatalf("expected POST, got %s", req.Method)
			}
			if req.URL.Path != "/ListAvailableProfiles" {
				t.Fatalf("expected ListAvailableProfiles path, got %s", req.URL.Path)
			}
			if got := req.Header.Get("Content-Type"); got != "application/json" {
				t.Fatalf("expected JSON content type, got %q", got)
			}
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(strings.NewReader(`{"profiles":[{"arn":" arn:aws:codewhisperer:us-east-1:123456789012:profile/fetched "}]} `)),
				Header:     make(http.Header),
			}, nil
		}),
	})
	t.Cleanup(func() { InitKiroHttpClient("") })

	requestAccount := account
	requestAccount.UsageCurrent = 0
	got, err := ResolveProfileArn(&requestAccount)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got != "arn:aws:codewhisperer:us-east-1:123456789012:profile/fetched" {
		t.Fatalf("expected fetched ARN, got %q", got)
	}
	if requestAccount.ProfileArn != got {
		t.Fatalf("expected account to be updated with fetched ARN, got %q", requestAccount.ProfileArn)
	}

	accounts := config.GetAccounts()
	if len(accounts) != 1 {
		t.Fatalf("expected one persisted account, got %d", len(accounts))
	}
	if accounts[0].ProfileArn != got {
		t.Fatalf("expected persisted account profile ARN %q, got %q", got, accounts[0].ProfileArn)
	}
	if accounts[0].UsageCurrent != 7 {
		t.Fatalf("expected profile cache update to preserve usage fields, got usageCurrent=%v", accounts[0].UsageCurrent)
	}
}

func TestRefreshAccountInfoUsesPrecisionUsageFields(t *testing.T) {
	if err := config.Init(tempDBPath(t)); err != nil {
		t.Fatalf("init config: %v", err)
	}
	kiroRestHttpStore.Store(&http.Client{
		Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			if req.URL.Path != "/getUsageLimits" {
				t.Fatalf("expected getUsageLimits path, got %s", req.URL.Path)
			}
			return &http.Response{
				StatusCode: http.StatusOK,
				Body: io.NopCloser(strings.NewReader(`{
					"usageBreakdownList": [
						{
							"resourceType": "CREDIT",
							"currentUsage": 2,
							"currentUsageWithPrecision": 2.91,
							"usageLimit": 10000,
							"usageLimitWithPrecision": 10000,
							"freeTrialInfo": {
								"currentUsage": 1,
								"currentUsageWithPrecision": 1.25,
								"usageLimit": 10,
								"usageLimitWithPrecision": 10.5,
								"freeTrialStatus": "ACTIVE"
							},
							"bonuses": [
								{
									"bonusCode": "0vbz#0",
									"bonusType": "FIRST_UPGRADE_TRIAL",
									"displayName": "Trial credits",
									"currentUsage": 12.5,
									"usageLimit": 500.0,
									"expiresAt": 1829669349.631,
									"status": "ACTIVE"
								},
								{
									"displayName": "Welcome credits",
									"currentUsage": 3,
									"currentUsageWithPrecision": 3.75,
									"usageLimit": 20,
									"usageLimitWithPrecision": 20.5
								}
							]
						}
					],
					"subscriptionInfo": {"subscriptionTitle": "KIRO POWER"}
				}`)),
				Header: make(http.Header),
			}, nil
		}),
	})
	t.Cleanup(func() { InitKiroHttpClient("") })

	info, err := RefreshAccountInfo(&config.Account{AccessToken: "token", ProfileArn: "arn:aws:codewhisperer:us-east-1:123456789012:profile/test"})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if diff := math.Abs(info.UsageCurrent - 2.91); diff > 0.000001 {
		t.Fatalf("expected precise usage 2.91, got %v", info.UsageCurrent)
	}
	if diff := math.Abs(info.UsagePercent - 0.000291); diff > 0.000001 {
		t.Fatalf("expected precise usage percent, got %v", info.UsagePercent)
	}
	if diff := math.Abs(info.TrialUsageCurrent - 1.25); diff > 0.000001 {
		t.Fatalf("expected precise trial usage 1.25, got %v", info.TrialUsageCurrent)
	}
	if diff := math.Abs(info.TrialUsageLimit - 10.5); diff > 0.000001 {
		t.Fatalf("expected precise trial limit 10.5, got %v", info.TrialUsageLimit)
	}
	want := []config.AccountBonus{
		{Code: "0vbz#0", Type: "FIRST_UPGRADE_TRIAL", Name: "Trial credits", UsageCurrent: 12.5, UsageLimit: 500, Status: "ACTIVE", ExpiresAt: 1829669349},
		{Name: "Welcome credits", UsageCurrent: 3.75, UsageLimit: 20.5, Status: "ACTIVE"},
	}
	if !slices.Equal(info.Bonuses, want) {
		t.Fatalf("bonuses = %+v, want %+v", info.Bonuses, want)
	}
}

func TestRefreshAccountInfoSendsEmptyBonuses(t *testing.T) {
	if err := config.Init(tempDBPath(t)); err != nil {
		t.Fatalf("init config: %v", err)
	}
	kiroRestHttpStore.Store(&http.Client{
		Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(strings.NewReader(`{"usageBreakdownList": []}`)),
				Header:     make(http.Header),
			}, nil
		}),
	})
	t.Cleanup(func() { InitKiroHttpClient("") })

	info, err := RefreshAccountInfo(&config.Account{AccessToken: "token", ProfileArn: "arn:aws:codewhisperer:us-east-1:123456789012:profile/test"})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if info.Bonuses == nil {
		t.Fatal("bonuses must be an empty list, never null, in the refresh reply")
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (fn roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) {
	return fn(req)
}

func TestParseSubscriptionTypeReadsEveryPlanSpelling(t *testing.T) {
	for raw, want := range map[string]string{
		"":                                "FREE",
		"KIRO FREE":                       "FREE",
		"Q_DEVELOPER_STANDALONE_FREE":     "FREE",
		"KIRO PRO":                        "PRO",
		"Q_DEVELOPER_STANDALONE_PRO":      "PRO",
		"KIRO PRO+":                       "PRO_PLUS",
		"Q_DEVELOPER_STANDALONE_PRO_PLUS": "PRO_PLUS",
		"KIRO PRO MAX":                    "PRO_MAX",
		"Q_DEVELOPER_STANDALONE_PRO_MAX":  "PRO_MAX",
		"KIRO POWER":                      "POWER",
		"Q_DEVELOPER_STANDALONE_POWER":    "POWER",
	} {
		if got := parseSubscriptionType(raw); got != want {
			t.Errorf("parseSubscriptionType(%q) = %q, want %q", raw, got, want)
		}
	}
}

func TestRefreshAccountInfoReadsSubscriptionTypeField(t *testing.T) {
	if err := config.Init(tempDBPath(t)); err != nil {
		t.Fatalf("init config: %v", err)
	}
	// The shape Kiro returns for a Pro Max account (captured from getUsageLimits):
	// the plan enum is in `type`, next to the display title.
	kiroRestHttpStore.Store(&http.Client{
		Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			return &http.Response{
				StatusCode: http.StatusOK,
				Body: io.NopCloser(strings.NewReader(`{
					"usageBreakdownList": [{"resourceType": "CREDIT", "currentUsage": 282, "usageLimit": 5000}],
					"subscriptionInfo": {"type": "Q_DEVELOPER_STANDALONE_PRO_MAX"}
				}`)),
				Header: make(http.Header),
			}, nil
		}),
	})
	t.Cleanup(func() { InitKiroHttpClient("") })

	info, err := RefreshAccountInfo(&config.Account{AccessToken: "token", ProfileArn: "arn:aws:codewhisperer:us-east-1:123456789012:profile/test"})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if info.SubscriptionType != "PRO_MAX" {
		t.Fatalf("expected PRO_MAX, got %q", info.SubscriptionType)
	}
}
