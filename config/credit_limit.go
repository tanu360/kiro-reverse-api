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

// bonusLeft is what b still holds at now (unix s): 0 once it is not active or has expired.
func bonusLeft(b AccountBonus, now int64) float64 {
	if !strings.EqualFold(b.Status, "ACTIVE") || (b.ExpiresAt > 0 && b.ExpiresAt <= now) {
		return 0
	}
	return max(b.UsageLimit-b.UsageCurrent, 0)
}

// BonusCreditsLeft is what acc's active bonuses still hold at now (unix s).
func BonusCreditsLeft(acc Account, now int64) float64 {
	var left float64
	for _, b := range acc.Bonuses {
		left += bonusLeft(b, now)
	}
	return left
}

// BonusExpiry is when the first of acc's bonuses with credits left at now expires
// (unix s); 0 when none of them expires.
func BonusExpiry(acc Account, now int64) int64 {
	var first int64
	for _, b := range acc.Bonuses {
		if b.ExpiresAt > 0 && bonusLeft(b, now) > 0 && (first == 0 || b.ExpiresAt < first) {
			first = b.ExpiresAt
		}
	}
	return first
}

// OutOfCredits reports whether acc has used its plan's credits and has no
// bonus credits left at now (unix s).
func OutOfCredits(acc Account, now int64) bool {
	return acc.UsageLimit > 0 && acc.UsageCurrent >= acc.UsageLimit && BonusCreditsLeft(acc, now) <= 0
}
