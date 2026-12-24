package config

import "strings"

// CreditAllowance is how many plan credits acc may use in one quota period:
// the plan's own limit, or the admin's cap when that is lower or the only one.
// 0 is unknown.
func CreditAllowance(acc Account) float64 {
	if acc.CreditLimit > 0 && (acc.UsageLimit <= 0 || acc.CreditLimit < acc.UsageLimit) {
		return acc.CreditLimit
	}
	return max(acc.UsageLimit, 0)
}

// BonusCreditsLeft is what acc's active bonuses still hold at now (unix s).
func BonusCreditsLeft(acc Account, now int64) float64 {
	var left float64
	for _, b := range acc.Bonuses {
		if !strings.EqualFold(b.Status, "ACTIVE") || (b.ExpiresAt > 0 && b.ExpiresAt <= now) {
			continue
		}
		left += max(b.UsageLimit-b.UsageCurrent, 0)
	}
	return left
}

// OutOfCredits reports whether acc has used its plan's credits and has no
// bonus credits left at now (unix s).
func OutOfCredits(acc Account, now int64) bool {
	return acc.UsageLimit > 0 && acc.UsageCurrent >= acc.UsageLimit && BonusCreditsLeft(acc, now) <= 0
}
