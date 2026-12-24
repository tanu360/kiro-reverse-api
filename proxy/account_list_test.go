package proxy

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"kiro-proxy/config"
	accountpool "kiro-proxy/pool"
)

func accountListHandler(t *testing.T, accounts ...config.Account) *Handler {
	t.Helper()
	if err := config.Init(tempDBPath(t)); err != nil {
		t.Fatal(err)
	}
	config.SetPassword("admin-password")
	for _, a := range accounts {
		if err := config.AddAccount(a); err != nil {
			t.Fatal(err)
		}
	}
	p := accountpool.GetPool()
	p.Reload()
	return &Handler{pool: p}
}

type accountPageBody struct {
	Accounts                                       []map[string]interface{}
	Total, Page, PageSize, AllAccounts, InRotation int
	Filters                                        map[string][]accountFilterOption
}

func getAccountPage(t *testing.T, h *Handler, query string) (body accountPageBody, ids string) {
	t.Helper()
	rec := serveRegionTestAdmin(h, http.MethodGet, "/admin/api/accounts/page?"+query, "")
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || rec.Code != http.StatusOK {
		t.Fatalf("%s: %d %v %s", query, rec.Code, err, rec.Body.String())
	}
	return body, joinIDs(body.Accounts)
}

func joinIDs(rows []map[string]interface{}) string {
	ids := make([]string, len(rows))
	for i, row := range rows {
		ids[i] = row["id"].(string)
	}
	return strings.Join(ids, " ")
}

func TestAccountListStatusTakesTheWorstState(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	ok := config.Account{Enabled: true, AccessToken: "t", ExpiresAt: now.Unix() + 60, UsageLimit: 100, UsageCurrent: 10}
	with := func(edit func(*config.Account)) config.Account {
		a := ok
		edit(&a)
		return a
	}
	spent := with(func(a *config.Account) { a.UsageCurrent = 100 })
	for _, tc := range []struct {
		name            string
		account         config.Account
		capped, overage bool
		want            string
	}{
		{"active", ok, false, false, "active"},
		{"active without an expiry", with(func(a *config.Account) { a.ExpiresAt = 0 }), false, false, "active"},
		{"ACTIVE is no ban", with(func(a *config.Account) { a.BanStatus = "ACTIVE" }), false, false, "active"},
		{"an unknown ban status is a ban", with(func(a *config.Account) { a.BanStatus = "LOCKED"; a.AccessToken = "" }), true, false, "banned"},
		{"suspended", with(func(a *config.Account) { a.BanStatus, a.BanReason = "BANNED", banReasonSuspended }), false, false, "suspended"},
		{"no token before no credits", with(func(a *config.Account) { a.AccessToken = ""; a.UsageCurrent = 100 }), false, false, "noToken"},
		{"no credits before the cap", spent, true, false, "outOfCredits"},
		{"bonus credits let it work", with(func(a *config.Account) {
			a.UsageCurrent = 100
			a.Bonuses = []config.AccountBonus{{Code: "c#0", UsageLimit: 500, Status: "ACTIVE", ExpiresAt: now.Unix() + 60}}
		}), false, false, "active"},
		{"over usage lets it work", spent, false, true, "active"},
		{"its own overage lets it work", with(func(a *config.Account) { a.UsageCurrent = 100; a.OverageStatus = "enabled" }), false, false, "active"},
		{"the cap holds with over usage", spent, true, true, "creditLimit"},
		{"expired before disabled", with(func(a *config.Account) { a.ExpiresAt = now.Unix() - 1; a.Enabled = false }), false, false, "expired"},
		{"switched off", with(func(a *config.Account) { a.Enabled = false }), false, false, "disabled"},
		{"silenced", with(func(a *config.Account) { a.Silent = true }), false, false, "disabled"},
		{"DISABLED", with(func(a *config.Account) { a.BanStatus = "DISABLED" }), false, false, "disabled"},
	} {
		if got := accountListStatus(tc.account, tc.capped, tc.overage, now); got != tc.want {
			t.Errorf("%s = %s, want %s", tc.name, got, tc.want)
		}
	}
}

func TestAccountsPageFiltersAndSorts(t *testing.T) {
	expired := time.Now().Unix() - 100
	valid := time.Now().Unix() + 3600
	h := accountListHandler(t,
		config.Account{ID: "a", Email: "dana@example.com", Nickname: "Primary", Notes: "Rotate it", Tags: []string{"Team-A", "vip"}, Enabled: true, AccessToken: "t", ExpiresAt: valid,
			Provider: "Enterprise", AuthMethod: "idc", SubscriptionType: "KIRO_PRO_PLUS", UsageLimit: 100, UsageCurrent: 40, UsagePercent: 0.4, RequestCount: 5, LastUsed: 50},
		config.Account{ID: "b", Email: "Bob@example.com", Tags: []string{"team-a"}, AccessToken: "t",
			AuthMethod: "idc", Region: "eu-west-1", SubscriptionType: "KIRO_TEAM", SubscriptionTitle: "Kiro Team", RequestCount: 50, LastUsed: 10, TrialUsageLimit: 10, TrialUsagePercent: 0.9},
		config.Account{ID: "c", Email: "cy@example.com", Enabled: true, AccessToken: "t", BanStatus: "BANNED", BanReason: "x", Provider: "github", RequestCount: 5},
		config.Account{ID: "d", Enabled: true, AccessToken: "t", ExpiresAt: expired, Provider: "Okta"},
	)

	for query, want := range map[string]string{
		"":                                 "a b c d",
		"status=active":                    "a",
		"status=disabled":                  "b",
		"status=attention":                 "c d",
		"status=expired":                   "d",
		"plan=proPlus":                     "a",
		"plan=KIRO_TEAM":                   "b",
		"plan=free":                        "c d",
		"auth=enterprise":                  "a b",
		"auth=okta":                        "d",
		"region=us-east-1":                 "a c d",
		"enabled=off":                      "b",
		"tag=TEAM-a":                       "a b",
		"tag=team":                         "",
		"search=+BOB+":                     "b",
		"search=prim":                      "a",
		"search=rotate":                    "a",
		"search=VIP":                       "a",
		"search=example&status=active":     "a",
		"search=nobody":                    "",
		"sort=account":                     "b c d a",
		"sort=account&order=desc":          "a d c b",
		"sort=status":                      "c d b a",
		"sort=requests&order=desc":         "b a c d",
		"sort=requests&order=asc":          "d a c b",
		"sort=usage&order=desc":            "b a c d",
		"sort=usage&order=asc":             "a b c d",
		"sort=lastUsed&order=desc":         "a b c d",
		"sort=lastUsed&order=asc":          "b a c d",
		"sort=expiry&order=asc":            "d a b c",
		"sort=expiry&order=desc":           "a d b c",
		"sort=unknown":                     "a b c d",
		"tag=team-a&sort=account&page=1":   "b a",
		"status=attention&sort=lastUsed":   "c d",
		"region=eu-west-1&enabled=off&q=x": "b",
	} {
		if body, ids := getAccountPage(t, h, query); ids != want || body.Total != len(strings.Fields(want)) {
			t.Errorf("%q = %q (total %d), want %q", query, ids, body.Total, want)
		}
		//! A selection of the whole view is the same accounts in the same order.
		rec := serveRegionTestAdmin(h, http.MethodGet, "/admin/api/accounts/refs?"+query, "")
		var refs []map[string]interface{}
		if err := json.Unmarshal(rec.Body.Bytes(), &refs); err != nil || joinIDs(refs) != want {
			t.Errorf("refs %q = %s, want %q", query, rec.Body.String(), want)
		}
	}

	//! The filter values count every account, whatever the view shows.
	body, _ := getAccountPage(t, h, "status=active")
	if body.AllAccounts != 4 || body.InRotation != 2 {
		t.Fatalf("all=%d rotation=%d, want 4 and 2", body.AllAccounts, body.InRotation)
	}
	for filter, want := range map[string]string{
		"status":  "[{active active 1} {disabled disabled 1} {banned banned 1} {expired expired 1}]",
		"plan":    "[{proPlus KIRO_PRO_PLUS 1} {KIRO_TEAM Kiro Team 1} {free  2}]",
		"auth":    "[{enterprise Enterprise 2} {github github 1} {okta Okta 1}]",
		"region":  "[{us-east-1 us-east-1 3} {eu-west-1 eu-west-1 1}]",
		"enabled": "[{on on 3} {off off 1}]",
		"tag":     "[{team-a Team-A 2} {vip vip 1}]",
	} {
		if got := fmt.Sprint(body.Filters[filter]); got != want {
			t.Errorf("%s options = %s, want %s", filter, got, want)
		}
	}
	//! The row is the one of the full list; the name list holds no more than a selection needs.
	if row := body.Accounts[0]; row["requestCount"] != 5.0 || row["hasToken"] != true || row["accessToken"] != nil {
		t.Fatalf("row = %v", row)
	}
	rec := serveRegionTestAdmin(h, http.MethodGet, "/admin/api/accounts/refs?status=banned", "")
	if got := strings.TrimSpace(rec.Body.String()); got != `[{"banStatus":"BANNED","email":"cy@example.com","id":"c"}]` {
		t.Fatalf("refs = %s", got)
	}
}

func TestAccountsPagePages(t *testing.T) {
	accounts := make([]config.Account, 30)
	for i := range accounts {
		accounts[i] = config.Account{ID: fmt.Sprintf("acc-%02d", i), Email: fmt.Sprintf("u%02d@example.com", i), AccessToken: "t"}
	}
	h := accountListHandler(t, accounts...)
	for query, want := range map[string]struct {
		page, pageSize, rows int
		first                string
	}{
		"":                       {1, 25, 25, "acc-00"},
		"page=2":                 {2, 25, 5, "acc-25"},
		"page=99":                {2, 25, 5, "acc-25"},
		"page=-1&pageSize=0":     {1, 25, 25, "acc-00"},
		"page=x&pageSize=10":     {1, 10, 10, "acc-00"},
		"page=3&pageSize=10":     {3, 10, 10, "acc-20"},
		"pageSize=9999":          {1, accountPageMaxSize, 30, "acc-00"},
		"page=4&search=u1":       {1, 25, 10, "acc-10"},
		"search=nobody&page=2":   {1, 25, 0, ""},
		"order=desc&sort=status": {1, 25, 25, "acc-00"},
	} {
		body, ids := getAccountPage(t, h, query)
		first, _, _ := strings.Cut(ids, " ")
		if body.Page != want.page || body.PageSize != want.pageSize || len(body.Accounts) != want.rows || first != want.first {
			t.Errorf("%q = page %d of %d rows, %d rows, first %q; want %+v", query, body.Page, body.PageSize, len(body.Accounts), first, want)
		}
	}

	h = accountListHandler(t)
	rec := serveRegionTestAdmin(h, http.MethodGet, "/admin/api/accounts/page", "")
	if body := rec.Body.String(); !strings.Contains(body, `"accounts":[]`) || !strings.Contains(body, `"tag":[]`) || !strings.Contains(body, `"total":0`) {
		t.Fatalf("an empty install = %s", body)
	}
}

func TestGetOneAccount(t *testing.T) {
	h := accountListHandler(t, config.Account{ID: "a/b", Email: "a@example.com", AccessToken: "secret", RequestCount: 7})
	rec := serveRegionTestAdmin(h, http.MethodGet, "/admin/api/accounts/"+url.PathEscape("a/b"), "")
	var row map[string]interface{}
	if err := json.Unmarshal(rec.Body.Bytes(), &row); err != nil || row["id"] != "a/b" || row["requestCount"] != 7.0 {
		t.Fatalf("one account = %d %s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), "secret") {
		t.Fatal("the row holds a secret")
	}
	if rec := serveRegionTestAdmin(h, http.MethodGet, "/admin/api/accounts/gone", ""); rec.Code != http.StatusNotFound || decodeAdminError(t, rec)["code"] != codeAccountNotFound {
		t.Fatalf("a missing account = %d %s", rec.Code, rec.Body.String())
	}
}

func TestSortAccountRowsKeepsTiesInOrder(t *testing.T) {
	rows := []accountListRow{{Account: config.Account{ID: "x"}}, {Account: config.Account{ID: "y"}}, {Account: config.Account{ID: "z"}}}
	for _, desc := range []bool{false, true} {
		sorted := slices.Clone(rows)
		sortAccountRows(sorted, desc, func(row accountListRow) (int, bool) { return 1, row.ID != "x" })
		if sorted[0].ID != "y" || sorted[1].ID != "z" || sorted[2].ID != "x" {
			t.Fatalf("desc=%v: %s %s %s", desc, sorted[0].ID, sorted[1].ID, sorted[2].ID)
		}
	}
}
