package proxy

import (
	"context"
	"net/http"
	"os"
	"testing"

	"kiro-proxy/config"
)

func TestMain(m *testing.M) {
	//! No test reaches Kiro: the create_response_api flag reads as off unless a test says otherwise.
	chatAPIFlagFetch = func(context.Context, *http.Client, *http.Request) (bool, error) { return false, nil }
	//! Nor the suspension probe: every account reads as not suspended unless a test says otherwise.
	suspensionProbe = func(context.Context, *config.Account) error { return nil }
	os.Exit(m.Run())
}
