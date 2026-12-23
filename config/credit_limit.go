package config

// CreditAllowance is how many plan credits acc may use in one quota period:
// the plan's own limit, or the admin's cap when that is lower or the only one.
// 0 is unknown.
func CreditAllowance(acc Account) float64 {
	if acc.CreditLimit > 0 && (acc.UsageLimit <= 0 || acc.CreditLimit < acc.UsageLimit) {
		return acc.CreditLimit
	}
	return max(acc.UsageLimit, 0)
}
