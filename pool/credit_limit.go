package pool

import (
	"time"

	"kiro-proxy/config"
)

// overCreditLimit reports whether acc has used up the credits its admin allows
// it for this quota period. spent is what it spent since its usage was last
// refreshed (spentSinceRefreshLocked), which UsageCurrent does not hold yet.
//
// Overage settings do not lift it: they say what happens past the plan's
// credits, and the admin's cap is an amount, wherever it lies.
func overCreditLimit(acc config.Account, spent float64, now time.Time) bool {
	if acc.CreditLimit <= 0 {
		return false
	}
	used := spent
	//! Past its reset the stored usage is the old period's; the credits are new. Without the exact
	//! moment only the day is known.
	reset := acc.NextResetDate != "" && acc.NextResetDate < now.Format(resetDateLayout)
	if acc.NextResetAt > 0 {
		reset = now.Unix() >= acc.NextResetAt
	}
	if !reset {
		used += acc.UsageCurrent
	}
	return used >= acc.CreditLimit
}

func (p *AccountPool) overCreditLimitLocked(acc *config.Account, now time.Time) bool {
	return overCreditLimit(*acc, p.spentSinceRefreshLocked(acc), now)
}

// CreditLimitReached reports whether acc is held out of rotation by its
// admin-set credit limit. It works for accounts out of rotation too.
func (p *AccountPool) CreditLimitReached(acc config.Account) bool {
	p.mu.RLock()
	defer p.mu.RUnlock()
	return p.overCreditLimitLocked(&acc, time.Now())
}
