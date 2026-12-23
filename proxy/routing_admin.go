package proxy

import (
	"errors"
	"fmt"
	"math"
	"net/http"

	"kiro-proxy/config"
)

var errPriorityRange = fmt.Errorf("priority must be an integer between 0 and %d", config.MaxAccountPriority)

// parseAccountPriority reads "priority" from a PUT /admin/api/accounts/{id}
// body. present is false when the key is absent. When it is present it must be
// a JSON number holding an integer in 0..MaxAccountPriority: a string, null, a
// fraction or an out-of-range value is an error, not clamped, so a script sees
// what it got wrong.
func parseAccountPriority(updates map[string]interface{}) (value int, present bool, err error) {
	raw, ok := updates["priority"]
	if !ok {
		return 0, false, nil
	}
	n, isNumber := raw.(float64)
	if !isNumber || n != math.Trunc(n) || n < 0 || n > config.MaxAccountPriority {
		return 0, true, errPriorityRange
	}
	return int(n), true, nil
}

var errWeightRange = fmt.Errorf("weight must be an integer between 0 and %d", config.MaxAccountWeight)

// parseAccountWeight reads "weight" from a PUT /admin/api/accounts/{id} body,
// with parseAccountPriority's rules: when present it must be a JSON number
// holding an integer in 0..MaxAccountWeight, or it is an error.
func parseAccountWeight(updates map[string]interface{}) (value int, present bool, err error) {
	raw, ok := updates["weight"]
	if !ok {
		return 0, false, nil
	}
	n, isNumber := raw.(float64)
	if !isNumber || n != math.Trunc(n) || n < 0 || n > config.MaxAccountWeight {
		return 0, true, errWeightRange
	}
	return int(n), true, nil
}

var errCreditLimitRange = errors.New("creditLimit must be a number of credits, 0 or more")

// parseAccountCreditLimit reads "creditLimit" from a PUT /admin/api/accounts/{id}
// body: when present it must be a JSON number, 0 (no limit) or more.
func parseAccountCreditLimit(updates map[string]interface{}) (value float64, present bool, err error) {
	raw, ok := updates["creditLimit"]
	if !ok {
		return 0, false, nil
	}
	n, isNumber := raw.(float64)
	if !isNumber || n < 0 {
		return 0, true, errCreditLimitRange
	}
	return n, true, nil
}

// writeCreditLimitRange answers 400 credit_limit_range.
func writeCreditLimitRange(w http.ResponseWriter) {
	writeAdminError(w, http.StatusBadRequest, codeCreditLimitRange, errCreditLimitRange.Error())
}

// writeWeightRange answers 400 weight_range.
func writeWeightRange(w http.ResponseWriter) {
	writeAdminError(w, http.StatusBadRequest, codeWeightRange, errWeightRange.Error())
}

// writePriorityRange answers 400 priority_range.
func writePriorityRange(w http.ResponseWriter) {
	writeAdminError(w, http.StatusBadRequest, codePriorityRange, errPriorityRange.Error())
}

// rejectInvalidRoutingMode answers 400 routing_mode_invalid and returns true
// when a settings patch carries a routingMode that is not a known mode. It runs
// before the patch writes anything.
func rejectInvalidRoutingMode(w http.ResponseWriter, mode *string) bool {
	if mode == nil || config.ValidRoutingMode(*mode) {
		return false
	}
	writeAdminError(w, http.StatusBadRequest, codeRoutingModeInvalid, config.ErrInvalidRoutingMode.Error())
	return true
}

// applyRoutingMode stores a validated routingMode from a settings patch and
// reports whether the handler may go on. The pool reads the mode on every
// pick, so it needs no reload.
func applyRoutingMode(w http.ResponseWriter, mode *string) bool {
	if mode == nil {
		return true
	}
	if err := config.UpdateRoutingMode(*mode); err != nil {
		if errors.Is(err, config.ErrInvalidRoutingMode) {
			writeAdminError(w, http.StatusBadRequest, codeRoutingModeInvalid, err.Error())
			return false
		}
		writeSaveError(w, err)
		return false
	}
	return true
}

// routingSettingsPatch is the routing part of a POST /admin/api/settings body,
// embedded in apiUpdateSettings' request so its fields decode from the top level.
type routingSettingsPatch struct {
	RoutingMode *string `json:"routingMode,omitempty"`
}
