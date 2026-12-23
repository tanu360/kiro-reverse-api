package proxy

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"kiro-proxy/config"
)

// The answers Kiro gave a suspended and a serving Builder ID account on 2026-12-18.
const (
	kiroSuspendedBody    = `{"message":"Your User ID is temporarily suspended. We detected unusual user activity and locked it as a security precaution. To restore access, please contact our support team to verify your identity: https://support.aws.amazon.com/#/contacts/kiro","reason":"TEMPORARILY_SUSPENDED"}`
	kiroInvalidModelBody = `{"message":"Invalid model ID. Please select a different model to continue.","reason":"INVALID_MODEL_ID"}`
)

func writeKiroAnswer(w http.ResponseWriter, status int, body string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, _ = io.WriteString(w, body)
}

func useRealSuspensionProbe(t *testing.T) {
	t.Helper()
	old := suspensionProbe
	suspensionProbe = probeSuspension
	t.Cleanup(func() { suspensionProbe = old })
}

func storedAccountForTest(t *testing.T, id string) config.Account {
	t.Helper()
	acc := findAccountByID(id)
	if acc == nil {
		t.Fatalf("account %s not stored", id)
	}
	return *acc
}

func TestProbeSuspensionReadsKiroAnswers(t *testing.T) {
	for _, tc := range []struct {
		name      string
		status    int
		body      string
		suspended bool
		proof     bool
	}{
		{"suspended", http.StatusForbidden, kiroSuspendedBody, true, true},
		{"serving account refused the model", http.StatusBadRequest, kiroInvalidModelBody, false, true},
		{"server error proves nothing", http.StatusInternalServerError, "boom", false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var sent string
			newStreamTestHandler(t, func(w http.ResponseWriter, r *http.Request) {
				body, _ := io.ReadAll(r.Body)
				sent = string(body)
				writeKiroAnswer(w, tc.status, tc.body)
			})
			err := probeSuspension(context.Background(), testAccount(t))
			if got := errors.Is(err, errAccountSuspended); got != tc.suspended {
				t.Fatalf("suspended=%v, want %v (err %v)", got, tc.suspended, err)
			}
			if notSuspended := err == nil; notSuspended != (tc.proof && !tc.suspended) {
				t.Fatalf("err=%v, want proof of no suspension=%v", err, tc.proof && !tc.suspended)
			}
			if !strings.Contains(sent, suspensionProbeModel) {
				t.Fatalf("probe did not ask for %s: %s", suspensionProbeModel, sent)
			}
		})
	}
}

func TestCheckSuspensionBansSuspendedAccount(t *testing.T) {
	h := newStreamTestHandler(t, func(w http.ResponseWriter, _ *http.Request) {
		writeKiroAnswer(w, http.StatusForbidden, kiroSuspendedBody)
	})
	useRealSuspensionProbe(t)
	if err := h.checkSuspension(context.Background(), testAccount(t)); !errors.Is(err, errAccountSuspended) {
		t.Fatalf("checkSuspension = %v, want a suspension", err)
	}
	acc := storedAccountForTest(t, "only")
	if acc.Enabled || acc.BanStatus != "BANNED" || acc.BanReason != banReasonSuspended {
		t.Fatalf("stored enabled=%v ban=%q reason=%q, want a suspension ban", acc.Enabled, acc.BanStatus, acc.BanReason)
	}
}

func TestCheckSuspensionLeavesServingAccountAlone(t *testing.T) {
	h := newStreamTestHandler(t, func(w http.ResponseWriter, _ *http.Request) {
		writeKiroAnswer(w, http.StatusBadRequest, kiroInvalidModelBody)
	})
	useRealSuspensionProbe(t)
	if err := h.checkSuspension(context.Background(), testAccount(t)); err != nil {
		t.Fatalf("checkSuspension = %v", err)
	}
	if acc := storedAccountForTest(t, "only"); !acc.Enabled || (acc.BanStatus != "" && acc.BanStatus != "ACTIVE") {
		t.Fatalf("serving account changed: enabled=%v ban=%q", acc.Enabled, acc.BanStatus)
	}
}

// Usage answers for a suspended account, so a usage refresh must not lift the suspension.
func TestUsageRefreshKeepsSuspensionButClearsAuthBan(t *testing.T) {
	newStreamTestHandler(t, func(http.ResponseWriter, *http.Request) { t.Fatal("unexpected inference") })
	if _, err := banAccount("only", "BANNED", banReasonSuspended); err != nil {
		t.Fatal(err)
	}
	if cleared, err := clearAccountBan("only"); err != nil || cleared {
		t.Fatalf("clearAccountBan on a suspension = %v, %v; want it kept", cleared, err)
	}
	if acc := storedAccountForTest(t, "only"); acc.BanReason != banReasonSuspended {
		t.Fatalf("suspension lost: %q", acc.BanReason)
	}

	if lifted, err := liftAutomaticBan("only"); err != nil || !lifted {
		t.Fatalf("liftAutomaticBan = %v, %v", lifted, err)
	}
	if _, err := banAccount("only", "BANNED", banReasonAuthFailed); err != nil {
		t.Fatal(err)
	}
	if cleared, err := clearAccountBan("only"); err != nil || !cleared {
		t.Fatalf("clearAccountBan on an auth ban = %v, %v; want it cleared", cleared, err)
	}
}

func TestAccountTestBansSuspensionAndLiftsItOnAnswer(t *testing.T) {
	suspended := true
	h := newStreamTestHandler(t, func(w http.ResponseWriter, _ *http.Request) {
		if suspended {
			writeKiroAnswer(w, http.StatusForbidden, kiroSuspendedBody)
			return
		}
		writeKiroTextResponse(t, w, "ok")
	})
	runTest := func() *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		h.apiTestAccount(rec, httptest.NewRequest(http.MethodPost, "/admin/api/accounts/only/test", strings.NewReader(`{"model":"claude-sonnet-4.5"}`)), "only")
		return rec
	}

	if rec := runTest(); rec.Code == http.StatusOK {
		t.Fatalf("test of a suspended account answered 200: %s", rec.Body.String())
	}
	if acc := storedAccountForTest(t, "only"); acc.Enabled || acc.BanStatus != "BANNED" || acc.BanReason != banReasonSuspended {
		t.Fatalf("after a failed test enabled=%v ban=%q reason=%q, want a suspension ban", acc.Enabled, acc.BanStatus, acc.BanReason)
	}

	suspended = false
	if rec := runTest(); rec.Code != http.StatusOK {
		t.Fatalf("test of a restored account = %d %s", rec.Code, rec.Body.String())
	}
	if acc := storedAccountForTest(t, "only"); !acc.Enabled || acc.BanStatus != "ACTIVE" || acc.BanReason != "" {
		t.Fatalf("after an answered test enabled=%v ban=%q reason=%q, want it back on", acc.Enabled, acc.BanStatus, acc.BanReason)
	}
}

func TestAccountTestKeepsManualDisable(t *testing.T) {
	h := newStreamTestHandler(t, func(w http.ResponseWriter, _ *http.Request) { writeKiroTextResponse(t, w, "ok") })
	if _, err := config.MutateAccount("only", func(acc *config.Account) bool { acc.Enabled = false; return true }); err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	h.apiTestAccount(rec, httptest.NewRequest(http.MethodPost, "/admin/api/accounts/only/test", strings.NewReader(`{}`)), "only")
	if rec.Code != http.StatusOK {
		t.Fatalf("test = %d %s", rec.Code, rec.Body.String())
	}
	if acc := storedAccountForTest(t, "only"); acc.Enabled {
		t.Fatal("an answered test switched on an account the admin switched off")
	}
}

func TestModelsSweepBansSuspendedAccountWithoutListing(t *testing.T) {
	h := newStreamTestHandler(t, func(http.ResponseWriter, *http.Request) { t.Fatal("unexpected inference") })
	old := suspensionProbe
	suspensionProbe = func(context.Context, *config.Account) error {
		return fmt.Errorf("%w: HTTP 403: %s", errAccountSuspended, kiroSuspendedBody)
	}
	t.Cleanup(func() { suspensionProbe = old })
	stubRestTransport(t, func(r *http.Request) (*http.Response, error) {
		t.Errorf("listed models of a suspended account: %s", r.URL)
		return jsonResponse(500, `{}`), nil
	})

	h.sweepModelsCache()

	if acc := storedAccountForTest(t, "only"); acc.Enabled || acc.BanReason != banReasonSuspended {
		t.Fatalf("sweep left a suspended account enabled=%v reason=%q", acc.Enabled, acc.BanReason)
	}
	h.modelsCacheMu.RLock()
	defer h.modelsCacheMu.RUnlock()
	if len(h.lastModelsSweep) != 1 || h.lastModelsSweep[0].OK {
		t.Fatalf("sweep result = %+v, want one failed account", h.lastModelsSweep)
	}
}

func TestProbeSuspensionIgnoresModelMappings(t *testing.T) {
	var sent string
	newStreamTestHandler(t, func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		sent = string(body)
		writeKiroAnswer(w, http.StatusBadRequest, kiroInvalidModelBody)
	})
	//! A substring rule matching the probe ID would turn it into a real, billed model.
	if err := config.UpdateModelMappings([]config.ModelMappingRule{{Key: "probe", Value: "claude-sonnet-4.5"}}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = config.UpdateModelMappings(config.DefaultModelMappings()) })
	if err := probeSuspension(context.Background(), testAccount(t)); err != nil {
		t.Fatalf("probe = %v", err)
	}
	if !strings.Contains(sent, `"modelId":"`+suspensionProbeModel+`"`) || strings.Contains(sent, "claude-sonnet-4.5") {
		t.Fatalf("probe sent a mapped model: %s", sent)
	}
}

func TestProbeSuspensionTriesOneEndpoint(t *testing.T) {
	newStreamTestHandler(t, func(http.ResponseWriter, *http.Request) { t.Fatal("unexpected default endpoint") })
	calls := [2]int{}
	servers := [2]*httptest.Server{}
	for i := range servers {
		servers[i] = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			calls[i]++
			writeKiroAnswer(w, http.StatusBadRequest, kiroInvalidModelBody)
		}))
		t.Cleanup(servers[i].Close)
	}
	kiroEndpoints = []kiroEndpoint{
		{URL: servers[0].URL, Origin: "AI_EDITOR", Name: "first"},
		{URL: servers[1].URL, Origin: "AI_EDITOR", Name: "second"},
	}
	if err := config.UpdateEndpointFallback(true); err != nil {
		t.Fatal(err)
	}
	if err := probeSuspension(context.Background(), testAccount(t)); err != nil {
		t.Fatalf("probe = %v", err)
	}
	if calls != [2]int{1, 0} {
		t.Fatalf("endpoint calls = %v, want only the first, once", calls)
	}
}

func TestProbeSuspensionNeedsKirosAnswer(t *testing.T) {
	newStreamTestHandler(t, func(w http.ResponseWriter, _ *http.Request) {
		writeKiroAnswer(w, http.StatusInternalServerError, `{"message":"upstream account suspended"}`)
	})
	if err := probeSuspension(context.Background(), testAccount(t)); err == nil || errors.Is(err, errAccountSuspended) {
		t.Fatalf("probe = %v, want an inconclusive error", err)
	}
}

func TestAuthBanNeverReplacesSuspension(t *testing.T) {
	newStreamTestHandler(t, func(http.ResponseWriter, *http.Request) { t.Fatal("unexpected inference") })
	if _, err := banAccount("only", "BANNED", banReasonSuspended); err != nil {
		t.Fatal(err)
	}
	if wrote, err := banAccount("only", "BANNED", banReasonAuthFailed); err != nil || wrote {
		t.Fatalf("auth ban over a suspension = %v, %v", wrote, err)
	}
	if acc := storedAccountForTest(t, "only"); acc.BanStatus != "BANNED" || acc.BanReason != banReasonSuspended {
		t.Fatalf("ban=%q reason=%q, want the suspension kept", acc.BanStatus, acc.BanReason)
	}
}

// disable, then a suspension, then an answered test: the admin's switch stays off throughout.
func TestSuspensionOfManuallyDisabledAccountStaysTheAdmins(t *testing.T) {
	h := newStreamTestHandler(t, func(w http.ResponseWriter, _ *http.Request) { writeKiroTextResponse(t, w, "ok") })
	if _, err := config.MutateAccount("only", func(acc *config.Account) bool { acc.Enabled = false; return true }); err != nil {
		t.Fatal(err)
	}
	if _, err := banAccount("only", "BANNED", banReasonSuspended); err != nil {
		t.Fatal(err)
	}
	if acc := storedAccountForTest(t, "only"); acc.Enabled || acc.BanStatus != "DISABLED" || acc.BanReason != banReasonSuspended {
		t.Fatalf("enabled=%v ban=%q reason=%q, want DISABLED with the suspension noted", acc.Enabled, acc.BanStatus, acc.BanReason)
	}
	rec := httptest.NewRecorder()
	h.apiTestAccount(rec, httptest.NewRequest(http.MethodPost, "/admin/api/accounts/only/test", strings.NewReader(`{}`)), "only")
	if rec.Code != http.StatusOK {
		t.Fatalf("test = %d %s", rec.Code, rec.Body.String())
	}
	if acc := storedAccountForTest(t, "only"); acc.Enabled {
		t.Fatal("an answered test switched on an account the admin switched off")
	}
}

func TestIdleSuspensionCheckDue(t *testing.T) {
	h := &Handler{}
	now := time.Unix(1_800_000_000, 0)
	old := now.Add(-2 * idleSuspensionCheckEvery).Unix()
	recent := now.Add(-time.Hour).Unix()
	if !h.idleSuspensionCheckDue(0, "new", now) {
		t.Fatal("a never used, never probed account must be probed")
	}
	if h.idleSuspensionCheckDue(recent, "busy", now) {
		t.Fatal("an account in use must not be probed: traffic finds its suspension")
	}
	h.suspensionProbes.note("idle", now.Add(-time.Hour))
	if h.idleSuspensionCheckDue(old, "idle", now) {
		t.Fatal("an idle account probed an hour ago must wait")
	}
	h.suspensionProbes.note("idle", now.Add(-2*idleSuspensionCheckEvery))
	if !h.idleSuspensionCheckDue(old, "idle", now) {
		t.Fatal("an idle account not probed for two days must be probed")
	}
}

func TestModelsSweepSkipsProbeForAccountInUse(t *testing.T) {
	h := newStreamTestHandler(t, func(http.ResponseWriter, *http.Request) { t.Fatal("unexpected inference") })
	probes := 0
	old := suspensionProbe
	suspensionProbe = func(context.Context, *config.Account) error { probes++; return nil }
	t.Cleanup(func() { suspensionProbe = old })
	//! The listing fails on purpose: a listed model would be published to the package-wide native set.
	stubRestTransport(t, func(*http.Request) (*http.Response, error) { return jsonResponse(500, `{}`), nil })
	h.pool.RecordOutcome("only", true, 10, 0.01)

	h.sweepModelsCache()

	if probes != 0 {
		t.Fatalf("probed an account in use %d times", probes)
	}
}
