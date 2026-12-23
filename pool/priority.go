package pool

import (
	"time"

	"kiro-proxy/config"
)

// firstByPriorityLocked is the priority routing mode's pick: of the accounts
// that can serve model right now (canServeLocked: not excluded, model listed,
// no cooldown, usable token, within its limit), the one with the highest
// Priority, ties going to the earliest in the account list. Nil when none can.
//
// It scans the pool in place on every pick, so there is no second ordering to
// go stale. Weight never changes an account's rank.
// The rotation cursor is left alone, so switching back to weighted resumes the
// rotation where it stopped. The pick counts as a start for the RPM limit, as
// a weighted pick does.
func (p *AccountPool) firstByPriorityLocked(model string, excluded map[string]bool) *config.Account {
	best := p.bestByPriorityLocked(model, excluded)
	if best == nil {
		return nil
	}
	accCopy := *best
	p.noteRPMStartLocked(accCopy.ID)
	return &accCopy
}

// bestByPriorityLocked is the account firstByPriorityLocked picks, without
// counting the pick for the RPM limit. It points into p.accounts.
func (p *AccountPool) bestByPriorityLocked(model string, excluded map[string]bool) *config.Account {
	allowOverUsage := config.GetAllowOverUsage()
	now := time.Now()
	var best *config.Account
	for i := range p.accounts {
		acc := &p.accounts[i]
		//! Strictly higher only: an equal priority later in the list never displaces the earlier one.
		if best != nil && acc.Priority <= best.Priority {
			continue
		}
		if !p.canServeLocked(acc, model, excluded, now, allowOverUsage) {
			continue
		}
		best = acc
	}
	return best
}

// outrankedLocked reports whether the routing mode takes a conversation off
// bound, its session affinity account. In priority mode, an account with a
// higher Priority number can serve model right now; an account of the same
// priority never outranks bound, so the conversation keeps its prompt cache.
// In reset-first mode, an account that ranks above bound on credits left or on
// its reset day can serve (resetOutranks). Always false in weighted and least-busy
// mode.
func (p *AccountPool) outrankedLocked(bound *config.Account, model string, excluded map[string]bool, mode string) bool {
	switch mode {
	case config.RoutingModePriority:
		best := p.bestByPriorityLocked(model, excluded)
		return best != nil && best.Priority > bound.Priority
	case config.RoutingModeResetFirst:
		best := p.bestByResetLocked(model, excluded, time.Now())
		return best != nil && resetOutranks(*best, *bound, time.Now())
	}
	return false
}
