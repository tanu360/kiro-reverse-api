package proxy

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"kiro-proxy/config"
	accountpool "kiro-proxy/pool"
)

func listAccounts(t *testing.T, h *Handler) []map[string]interface{} {
	t.Helper()
	rec := httptest.NewRecorder()
	h.apiGetAccounts(rec, httptest.NewRequest(http.MethodGet, "/admin/api/accounts", nil))
	var list []map[string]interface{}
	if err := json.Unmarshal(rec.Body.Bytes(), &list); err != nil {
		t.Fatalf("decode list: %v %s", err, rec.Body.String())
	}
	return list
}

func TestAdminUpdateAccountCreditLimit(t *testing.T) {
	initRoutingAdminConfig(t)
	reset := time.Now().AddDate(0, 0, 5).Format("2006-01-02")
	if err := config.AddAccount(config.Account{ID: "a", Enabled: true, AccessToken: "t", UsageCurrent: 90, UsageLimit: 500, NextResetDate: reset}); err != nil {
		t.Fatalf("add account: %v", err)
	}
	p := accountpool.GetPool()
	p.Reload()
	h := &Handler{pool: p}

	for _, bad := range []string{`"5"`, `-1`, `null`} {
		rec := putAccount(h, "a", `{"nickname":"x","creditLimit":`+bad+`}`)
		if rec.Code != http.StatusBadRequest || decodeAdminError(t, rec)["code"] != codeCreditLimitRange {
			t.Fatalf("%s: status=%d body=%s, want 400 %s", bad, rec.Code, rec.Body.String(), codeCreditLimitRange)
		}
	}
	if got := config.GetAccounts()[0]; got.CreditLimit != 0 || got.Nickname != "" {
		t.Fatalf("a refused limit wrote %+v", got)
	}

	if rec := putAccount(h, "a", `{"creditLimit":90}`); rec.Code != http.StatusOK {
		t.Fatalf("PUT creditLimit: status=%d body=%s", rec.Code, rec.Body.String())
	}
	if acc := p.GetNext(); acc != nil {
		t.Fatalf("a capped account was picked: %+v", acc)
	}
	if _, available := h.accountAvailabilityNow(); available != 0 || p.AvailableCount() != 0 {
		t.Fatalf("available = %d and %d, want 0", available, p.AvailableCount())
	}
	stored := config.GetAccounts()[0]
	if state := h.accountMetricState(stored, true); state != "over_limit" {
		t.Fatalf("metric state = %s, want over_limit", state)
	}
	if !stored.Enabled || stored.BanStatus != "" {
		t.Fatalf("the limit must never disable or ban: %+v", stored)
	}
	if got := listAccounts(t, h)[0]; got["creditLimit"] != 90.0 || got["creditLimitHit"] != true {
		t.Fatalf("list row = %v / %v, want 90 and reached", got["creditLimit"], got["creditLimitHit"])
	}

	//! 0 lifts the limit, and the next pick sees it.
	if rec := putAccount(h, "a", `{"creditLimit":0}`); rec.Code != http.StatusOK {
		t.Fatalf("clear: status=%d", rec.Code)
	}
	if acc := p.GetNext(); acc == nil || acc.ID != "a" {
		t.Fatalf("pick after the limit was lifted = %+v", acc)
	}
}

func TestCreditLimitSurvivesExportReloginAndBackup(t *testing.T) {
	h := newRegionTestAdmin(t)
	modelCalls := stubImportNetwork(t)
	key := `"kiroApiKey":"ksk_capped","authMethod":"api_key","region":"eu-central-1"`
	if rec := serveRegionTestAdmin(h, http.MethodPost, "/admin/api/auth/credentials", `{`+key+`,"creditLimit":250}`); rec.Code != http.StatusOK {
		t.Fatalf("import: %d %s", rec.Code, rec.Body.String())
	}
	waitForModelRefresh(t, modelCalls, "Bearer ksk_capped")
	account := config.GetAccounts()[0]
	if account.CreditLimit != 250 {
		t.Fatalf("imported limit = %v, want 250", account.CreditLimit)
	}

	rec := serveRegionTestAdmin(h, http.MethodPost, "/admin/api/export", `{"ids":["`+account.ID+`"]}`)
	var exported struct {
		Accounts []struct {
			CreditLimit float64 `json:"creditLimit"`
		} `json:"accounts"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &exported); err != nil || len(exported.Accounts) != 1 || exported.Accounts[0].CreditLimit != 250 {
		t.Fatalf("export (%v) = %s", err, rec.Body.String())
	}

	//! A stored limit is the newer choice: importing an old export must not undo it.
	if rec := putAccount(h, account.ID, `{"creditLimit":400}`); rec.Code != http.StatusOK {
		t.Fatalf("raise: %d", rec.Code)
	}
	if rec := serveRegionTestAdmin(h, http.MethodPost, "/admin/api/auth/credentials", `{`+key+`,"creditLimit":250}`); rec.Code != http.StatusOK {
		t.Fatalf("re-import: %d %s", rec.Code, rec.Body.String())
	}
	if got := config.GetAccounts(); len(got) != 1 || got[0].CreditLimit != 400 {
		t.Fatalf("after the re-import: %+v", got)
	}

	merged := mergeRelogin(config.Account{ID: "a", CreditLimit: 400, UsageCurrent: 400}, config.Account{Email: "new@example.com"}, true)
	if merged.CreditLimit != 400 || merged.UsageCurrent != 0 {
		t.Fatalf("a re-login must keep the limit and drop the old usage: %+v", merged)
	}

	backup, err := config.CreateBackup("test", "manual")
	if err != nil {
		t.Fatalf("CreateBackup: %v", err)
	}
	if rec := putAccount(h, account.ID, `{"creditLimit":0}`); rec.Code != http.StatusOK {
		t.Fatalf("clear: %d", rec.Code)
	}
	if err := config.RestoreBackup(backup.ID); err != nil {
		t.Fatalf("RestoreBackup: %v", err)
	}
	if got := config.GetAccounts()[0].CreditLimit; got != 400 {
		t.Fatalf("restored limit = %v, want 400", got)
	}
}

func TestUsageAlertAndForecastCountAgainstTheCreditLimit(t *testing.T) {
	now := time.Now()
	acc := config.Account{ID: "a", Enabled: true, UsageCurrent: 80, UsageLimit: 1000, CreditLimit: 100, NextResetDate: now.AddDate(0, 0, 5).Format("2006-01-02")}
	if send, _ := evalAccountUsage(acc, []int{80, 90}, alertState{}, now.Unix()); send != 80 {
		t.Fatalf("alert threshold = %d, want 80", send)
	}
	if used, limit, n := poolUsage([]config.Account{acc}); used != 80 || limit != 100 || n != 1 {
		t.Fatalf("pool usage = %v of %v over %d", used, limit, n)
	}
	if f := forecastAccount(acc, accountSpend{}, 5, now); f.Remaining != 15 {
		t.Fatalf("remaining = %v, want 15", f.Remaining)
	}
	//! A limit past the plan leaves the plan's credits as the measure.
	acc.CreditLimit = 5000
	if got := config.CreditAllowance(acc); got != 1000 {
		t.Fatalf("allowance = %v, want 1000", got)
	}
}

func TestAccountMetricStateCountsBonusCreditsLeft(t *testing.T) {
	h := &Handler{}
	spent := config.Account{Enabled: true, UsageCurrent: 50, UsageLimit: 50}
	if state := h.accountMetricState(spent, false); state != "over_limit" {
		t.Fatalf("spent state = %s, want over_limit", state)
	}
	spent.Bonuses = []config.AccountBonus{{Code: "c#0", UsageLimit: 500, Status: "ACTIVE"}}
	if state := h.accountMetricState(spent, false); state != "active" {
		t.Fatalf("state with bonus credits left = %s, want active", state)
	}
}
