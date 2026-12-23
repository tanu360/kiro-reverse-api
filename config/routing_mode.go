package config

import "errors"

// Routing modes: how the pool picks the account for a new request.
//   - least_busy: the account with the fewest requests in flight for its weight;
//     ties follow the weighted rotation, so an idle pool still takes turns by
//     weight. The default: requests to a model run from seconds to minutes, and
//     only this mode sees how long each account is held.
//   - weighted: round-robin over the enabled accounts, an account with weight N
//     taking N slots of the rotation. It promises each account its share of the
//     requests, which least_busy gives up.
//   - priority: the first account that can serve, in descending Account.Priority
//     order (ties keep the account-list order). Weight is ignored.
//   - reset_first: the account whose credits reset soonest (NextResetDate),
//     among those with credits left; ties go to the one with more credits
//     left, then to the account-list order. Weight and priority are ignored.
const (
	RoutingModeWeighted   = "weighted"
	RoutingModePriority   = "priority"
	RoutingModeResetFirst = "reset_first"
	RoutingModeLeastBusy  = "least_busy"

	// MaxAccountPriority bounds Account.Priority (0..999, higher is tried first).
	MaxAccountPriority = 999

	// MaxAccountWeight bounds Account.Weight (0..100). The weighted cycle holds
	// one slot per unit of weight, so an unbounded weight would make every
	// reload build a cycle of billions of slots.
	MaxAccountWeight = 100
)

var ErrInvalidRoutingMode = errors.New(`routingMode must be "weighted", "priority", "reset_first" or "least_busy"`)

// GetRoutingMode returns the routing mode, least_busy when it is unset or not a
// known mode (a hand-edited config), so a typo never strands the pool.
func GetRoutingMode() string {
	cfgLock.RLock()
	defer cfgLock.RUnlock()
	if cfg == nil || !ValidRoutingMode(cfg.RoutingMode) {
		return RoutingModeLeastBusy
	}
	return cfg.RoutingMode
}

// UpdateRoutingMode stores mode, which must be one of the routing modes.
// The pool reads it on every pick, so the change applies without a reload.
func UpdateRoutingMode(mode string) error {
	if !ValidRoutingMode(mode) {
		return ErrInvalidRoutingMode
	}
	cfgLock.Lock()
	defer cfgLock.Unlock()
	cfg.RoutingMode = mode
	return Save()
}

// ValidRoutingMode reports whether mode is one of the routing modes.
func ValidRoutingMode(mode string) bool {
	switch mode {
	case RoutingModeWeighted, RoutingModePriority, RoutingModeResetFirst, RoutingModeLeastBusy:
		return true
	}
	return false
}

// ValidAccountWeight reports whether n is an account weight the admin API accepts.
func ValidAccountWeight(n int) bool {
	return n >= 0 && n <= MaxAccountWeight
}

// ValidAccountPriority reports whether n is an account priority the admin API accepts.
func ValidAccountPriority(n int) bool {
	return n >= 0 && n <= MaxAccountPriority
}
