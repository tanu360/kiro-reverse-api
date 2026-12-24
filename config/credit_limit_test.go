package config

import "testing"

func TestOutOfCreditsCountsBonusCreditsLeft(t *testing.T) {
	const now = 1_800_000_000
	active := AccountBonus{Code: "b1", UsageCurrent: 100, UsageLimit: 500, Status: "ACTIVE", ExpiresAt: now + 60}
	with := func(edit func(*AccountBonus)) AccountBonus {
		b := active
		edit(&b)
		return b
	}
	spent := func(bonuses ...AccountBonus) Account {
		return Account{UsageCurrent: 235, UsageLimit: 235, Bonuses: bonuses}
	}
	for _, tc := range []struct {
		name    string
		account Account
		left    float64
		out     bool
	}{
		{"plan credits left", Account{UsageCurrent: 10, UsageLimit: 235}, 0, false},
		{"unknown limit", Account{UsageCurrent: 10}, 0, false},
		{"plan spent, no bonus", spent(), 0, true},
		{"plan spent, active bonus", spent(active), 400, false},
		{"bonus with no expiry", spent(with(func(b *AccountBonus) { b.ExpiresAt = 0 })), 400, false},
		{"bonus used up", spent(with(func(b *AccountBonus) { b.UsageCurrent = 500 })), 0, true},
		{"bonus past its expiry", spent(with(func(b *AccountBonus) { b.ExpiresAt = now })), 0, true},
		{"bonus not active", spent(with(func(b *AccountBonus) { b.Status = "EXPIRED" })), 0, true},
		{"bonuses add up", spent(active, with(func(b *AccountBonus) { b.Code, b.UsageCurrent = "b2", 450 })), 450, false},
	} {
		if got := BonusCreditsLeft(tc.account, now); got != tc.left {
			t.Errorf("%s: BonusCreditsLeft = %v, want %v", tc.name, got, tc.left)
		}
		if got := OutOfCredits(tc.account, now); got != tc.out {
			t.Errorf("%s: OutOfCredits = %v, want %v", tc.name, got, tc.out)
		}
	}
}
