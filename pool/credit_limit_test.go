package pool

import (
	"testing"
	"time"

	"kiro-proxy/config"
)

func TestCreditLimitHoldsAnAccountUntilTheResetOrAChange(t *testing.T) {
	useRoutingMode(t, config.RoutingModeWeighted)
	p := newTestPool(
		config.Account{ID: "capped", CreditLimit: 100, UsageCurrent: 90, UsageLimit: 500, NextResetDate: inDays(5), LastRefresh: 10},
		config.Account{ID: "free", UsageCurrent: 90, UsageLimit: 500, NextResetDate: inDays(5), LastRefresh: 10},
	)
	if got := p.AvailableCount(); got != 2 {
		t.Fatalf("available under the limit = %d, want 2", got)
	}

	//! Spending between two usage refreshes counts at once, not at the next refresh.
	p.noteSpend("capped", 10)
	wantAll(t, picks(p, 4, "", nil), "free")
	if got := p.AvailableCount(); got != 1 {
		t.Fatalf("available past the limit = %d, want 1", got)
	}
	if !p.CreditLimitReached(p.accounts[0]) || p.CreditLimitReached(p.accounts[1]) {
		t.Fatal("only the capped account has reached its limit")
	}
	if acc := p.GetPreferredForModelExcluding("capped", "", nil); acc == nil || acc.ID != "free" {
		t.Fatalf("a bound conversation got %v, want the other account", acc)
	}

	p.accounts[0].CreditLimit = 200
	if p.CreditLimitReached(p.accounts[0]) {
		t.Fatal("a raised limit must free the account at once")
	}
	p.accounts[0].CreditLimit = 100
	//! The reset day has passed and no refresh has run yet: the stored usage is the old period's.
	p.accounts[0].LastRefresh = 11
	p.accounts[0].NextResetDate = inDays(-1)
	if p.CreditLimitReached(p.accounts[0]) {
		t.Fatal("a passed reset must free the account")
	}
	//! The exact moment counts when Kiro gave one: the reset day has hours before and after it.
	p.accounts[0].NextResetDate = inDays(0)
	p.accounts[0].UsageCurrent = 100
	p.accounts[0].NextResetAt = time.Now().Add(-time.Second).Unix()
	if p.CreditLimitReached(p.accounts[0]) {
		t.Fatal("a reset earlier today must free the account")
	}
	p.accounts[0].NextResetAt = time.Now().Add(time.Hour).Unix()
	if !p.CreditLimitReached(p.accounts[0]) {
		t.Fatal("a reset later today must not free the account yet")
	}
}

func TestCreditLimitIgnoresOverageSettings(t *testing.T) {
	useRoutingMode(t, config.RoutingModeWeighted)
	now := time.Now()
	acc := config.Account{ID: "a", CreditLimit: 100, UsageCurrent: 100, UsageLimit: 500, OverageStatus: "ENABLED"}
	p := newTestPool(acc)
	if p.eligibleLocked(&p.accounts[0], "", nil, now, true) {
		t.Fatal("overage must not lift the admin's limit")
	}
	//! A limit past the plan's credits caps the overage, and does not allow it by itself.
	above := config.Account{ID: "b", CreditLimit: 700, UsageCurrent: 600, UsageLimit: 500}
	if p.eligibleLocked(&above, "", nil, now, false) {
		t.Fatal("a limit above the plan must not turn overage on")
	}
	if !p.eligibleLocked(&above, "", nil, now, true) {
		t.Fatal("overage may run up to the admin's limit")
	}
	above.UsageCurrent = 700
	if p.eligibleLocked(&above, "", nil, now, true) {
		t.Fatal("overage must stop at the admin's limit")
	}
}

func TestSelfHealLeavesACreditLimitedAccount(t *testing.T) {
	now := time.Now()
	acc := config.Account{ID: "a", AccessToken: "t", CreditLimit: 100, UsageCurrent: 100, UsageLimit: 500}
	if newTestPool().HealCandidate(acc, now) {
		t.Fatal("healing cannot free an account held by its credit limit")
	}
	//! The credits it spent since its last usage refresh count too, as they do for the picker.
	local := config.Account{ID: "b", AccessToken: "t", CreditLimit: 100, UsageCurrent: 95, UsageLimit: 500}
	spent := newTestPool(local)
	spent.spend = map[string]localSpend{"b": {credits: 5}}
	if spent.HealCandidate(local, now) {
		t.Fatal("healing cannot free an account whose unrefreshed credits reach its limit")
	}
	p := newTestPool(acc)
	p.cooldowns = map[string]time.Time{"a": now.Add(time.Hour)}
	p.setKindLocked("a", CooldownError)
	if view := p.HealView(now); view.Servable || len(view.Cooled) != 0 {
		t.Fatalf("heal view = %+v, want nothing to heal", view)
	}
}

func TestResetFirstRanksByTheCreditsAnAccountMayUse(t *testing.T) {
	useRoutingMode(t, config.RoutingModeResetFirst)
	p := newTestPool(
		config.Account{ID: "capped", CreditLimit: 150, UsageCurrent: 100, UsageLimit: 500, NextResetDate: inDays(5)},
		config.Account{ID: "free", UsageCurrent: 400, UsageLimit: 500, NextResetDate: inDays(5)},
	)
	wantAll(t, picks(p, 2, "", nil), "free")
}
