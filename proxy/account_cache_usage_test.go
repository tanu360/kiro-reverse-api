package proxy

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"
	"time"

	"kiro-proxy/config"
	"kiro-proxy/db"
)

func TestAccountCacheUsageIsWeightedAndSurvivesRetention(t *testing.T) {
	setupLogRetentionTest(t)
	now := time.Unix(1_800_000_000, 0)
	d, err := db.Get()
	if err != nil {
		t.Fatal(err)
	}
	insert := func(ts int64, account string, success, in, read, write int) {
		t.Helper()
		if _, err := d.Exec(`INSERT INTO requests (ts, account_id, model, in_tokens, success, cache_read_tokens, cache_write_tokens) VALUES (?, ?, 'm', ?, ?, ?, ?)`,
			ts, account, in, success, read, write); err != nil {
			t.Fatal(err)
		}
	}
	old := now.Unix() - 60*day
	//! 10 % of the big prompt and all of the small one: 200 of 1,100, not the 55 % average.
	insert(old, "hit", 1, 1000, 100, 0)
	insert(now.Unix(), "hit", 1, 100, 100, 0)
	insert(now.Unix(), "hit", 0, 5000, 0, 0)
	insert(old, "write-only", 1, 300, 0, 300)
	insert(now.Unix(), "never", 1, 400, 0, 0)
	insert(now.Unix(), "", 1, 400, 400, 0)
	insert(now.Unix(), "deleted", 1, 10, 10, 0)

	want := map[string]accountCacheUsage{
		"hit":        {InTokens: 1100, CacheReadTokens: 200},
		"write-only": {InTokens: 300},
		"deleted":    {InTokens: 10, CacheReadTokens: 10},
	}
	check := func(when string) {
		t.Helper()
		got, err := loadAccountCacheUsage()
		if err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("%s: %+v, want %+v", when, got, want)
		}
	}
	check("before the prune")
	if err := config.UpdateLogRetentionDays(30); err != nil {
		t.Fatal(err)
	}
	if n, _, err := pruneRequestLog(now, 30, nil); err != nil || n != 2 {
		t.Fatalf("pruned %d rows (%v), want 2", n, err)
	}
	check("after the prune")

	//! The endpoint names configured accounts only, and leaves one without counts out.
	for _, id := range []string{"hit", "never"} {
		if err := config.AddAccount(config.Account{ID: id}); err != nil {
			t.Fatal(err)
		}
	}
	rec := httptest.NewRecorder()
	(&Handler{}).apiAccountCacheUsage(rec, httptest.NewRequest(http.MethodGet, "/admin/api/accounts/cache-usage", nil))
	var body accountCacheUsageResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode: %v %s", err, rec.Body.String())
	}
	if len(body.Accounts) != 1 || body.Accounts["hit"] != want["hit"] {
		t.Fatalf("endpoint = %+v", body.Accounts)
	}
}
