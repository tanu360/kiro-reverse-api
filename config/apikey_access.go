package config

import (
	"errors"
	"fmt"
	"strings"

	"kiro-proxy/textfmt"
)

// Client API key access: the account allowlist, the successful-call limit and
// regenerating a key's secret in place.

var (
	ErrCallLimitNegative    = errors.New("call limit must be zero or positive")
	ErrApiKeyUnknownAccount = errors.New("api key lists an account that does not exist")
	// ErrApiKeyCallLimitExceeded wraps every call limit refusal; its text leads
	// the message clients get with the 429.
	ErrApiKeyCallLimitExceeded = errors.New("API key call limit reached")
)

// regenerateApiKeyAttempts bounds the retries when a fresh value collides with
// another key. Two 256-bit random values never collide in practice.
const regenerateApiKeyAttempts = 5

// pendingUsage is what a key's unfinished requests hold: one call each and their
// estimated tokens.
type pendingUsage struct {
	calls  int64
	tokens int64
}

// apiKeyPending is, per key id, what requests in progress hold. The call and token
// limits count it as used, so concurrent requests cannot overrun them. It lives in
// memory only: a restart ends every request it counts. Guarded by cfgLock.
var apiKeyPending = map[string]pendingUsage{}

// credentialAccountIDs is the set of account ids in the credentials store, or
// nil when that store is not the active one and cfg.Accounts holds the
// accounts (the same choice GetAccounts makes). Callers read it before they
// take cfgLock, so credLock is never taken under cfgLock here.
func credentialAccountIDs() map[string]bool {
	credLock.RLock()
	defer credLock.RUnlock()
	if !credLoaded {
		return nil
	}
	ids := make(map[string]bool, len(credentials))
	for i := range credentials {
		ids[credentials[i].ID] = true
	}
	return ids
}

// normalizeApiKeyAccountIDsLocked trims, drops blanks and duplicates, and checks
// that every id is a stored account: one in credIDs when the credentials store
// is active (credIDs from credentialAccountIDs), else one in cfg.Accounts. An
// id already on the key (previous) stays valid after its account is deleted,
// so a stale id never blocks an unrelated edit. An empty result is nil: every
// account. Caller holds cfgLock.
func normalizeApiKeyAccountIDsLocked(ids, previous []string, credIDs map[string]bool) ([]string, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	known := make(map[string]bool, len(cfg.Accounts)+len(credIDs)+len(previous))
	if credIDs != nil {
		for id := range credIDs {
			known[id] = true
		}
	} else {
		for i := range cfg.Accounts {
			known[cfg.Accounts[i].ID] = true
		}
	}
	for _, id := range previous {
		known[id] = true
	}
	seen := make(map[string]bool, len(ids))
	out := make([]string, 0, len(ids))
	for _, raw := range ids {
		id := strings.TrimSpace(raw)
		if id == "" || seen[id] {
			continue
		}
		if !known[id] {
			return nil, ErrApiKeyUnknownAccount
		}
		seen[id] = true
		out = append(out, id)
	}
	if len(out) == 0 {
		return nil, nil
	}
	return out, nil
}

// repointApiKeyAccountsLocked moves every key bound to a removed account onto
// keepID, keeping the list order and dropping the duplicate when the key
// already lists keepID. It returns the changed keys' previous lists by index,
// for a rollback, or nil when no key changed. Caller holds cfgLock for writing.
func repointApiKeyAccountsLocked(keepID string, removeIDs []string) map[int][]string {
	remove := make(map[string]bool, len(removeIDs))
	for _, id := range removeIDs {
		if id != "" && id != keepID {
			remove[id] = true
		}
	}
	var previous map[int][]string
	for i := range cfg.ApiKeys {
		ids := cfg.ApiKeys[i].AccountIDs
		hit := false
		for _, id := range ids {
			if remove[id] {
				hit = true
				break
			}
		}
		if !hit {
			continue
		}
		seen := make(map[string]bool, len(ids))
		next := make([]string, 0, len(ids))
		for _, id := range ids {
			if remove[id] {
				id = keepID
			}
			if seen[id] {
				continue
			}
			seen[id] = true
			next = append(next, id)
		}
		if previous == nil {
			previous = make(map[int][]string)
		}
		previous[i] = ids
		cfg.ApiKeys[i].AccountIDs = next
	}
	return previous
}

// restoreApiKeyAccountsLocked undoes repointApiKeyAccountsLocked after a failed
// save. Caller holds cfgLock for writing.
func restoreApiKeyAccountsLocked(previous map[int][]string) {
	for i, ids := range previous {
		cfg.ApiKeys[i].AccountIDs = ids
	}
}

// RepointApiKeyAccounts is repointApiKeyAccountsLocked with its own lock and
// save, for a merge done in the credentials store.
func RepointApiKeyAccounts(keepID string, removeIDs []string) error {
	cfgLock.Lock()
	defer cfgLock.Unlock()
	if cfg == nil {
		return errors.New("config not initialized")
	}
	previous := repointApiKeyAccountsLocked(keepID, removeIDs)
	if previous == nil {
		return nil
	}
	if err := Save(); err != nil {
		restoreApiKeyAccountsLocked(previous)
		return err
	}
	return nil
}

func validateApiKeyCallLimit(limit int64) error {
	if limit < 0 {
		return ErrCallLimitNegative
	}
	return nil
}

// callLimitError is the 429 text for a key out of calls. In-progress calls are
// named only when they, not finished ones, fill the limit.
func callLimitError(limit, used, pending int64) error {
	calls := textfmt.Count(int(limit), "successful call", "successful calls")
	if pending > 0 && used < limit {
		return fmt.Errorf("%w: %d of %s used, %d more in progress", ErrApiKeyCallLimitExceeded, used, calls, pending)
	}
	return fmt.Errorf("%w: %d of %s used", ErrApiKeyCallLimitExceeded, used, calls)
}

// ApiKeyCallLimitError reports a key that has used up its call limit, or nil.
// Calls still in progress do not count here; the reservation counts them.
func ApiKeyCallLimitError(entry ApiKeyEntry) error {
	if entry.CallLimit > 0 && entry.SuccessfulCalls >= entry.CallLimit {
		return callLimitError(entry.CallLimit, entry.SuccessfulCalls, 0)
	}
	return nil
}

// reserveUsageLocked holds one of the key's remaining calls and tokens for a request
// that is starting, or refuses when finished plus in-progress requests fill a limit.
// Caller holds cfgLock for writing.
func reserveUsageLocked(i int, tokens int64) error {
	entry := &cfg.ApiKeys[i]
	pending := apiKeyPending[entry.ID]
	if entry.CallLimit > 0 && entry.SuccessfulCalls+pending.calls >= entry.CallLimit {
		return callLimitError(entry.CallLimit, entry.SuccessfulCalls, pending.calls)
	}
	if entry.TokenLimit > 0 && entry.TokensUsed+pending.tokens+tokens > entry.TokenLimit {
		return errors.New("token limit exceeded")
	}
	apiKeyPending[entry.ID] = pendingUsage{calls: pending.calls + 1, tokens: pending.tokens + tokens}
	return nil
}

// releaseUsageLocked gives back what reserveUsageLocked held for one request.
// Caller holds cfgLock for writing.
func releaseUsageLocked(id string, tokens int64) {
	pending := apiKeyPending[id]
	if pending.calls <= 1 {
		delete(apiKeyPending, id)
		return
	}
	apiKeyPending[id] = pendingUsage{calls: pending.calls - 1, tokens: max(pending.tokens-tokens, 0)}
}

// ApiKeyAccountIDs returns a copy of the key's allowlist; nil means every account.
func ApiKeyAccountIDs(entry ApiKeyEntry) []string {
	if len(entry.AccountIDs) == 0 {
		return nil
	}
	return append([]string(nil), entry.AccountIDs...)
}

// RegenerateApiKey gives the key a fresh random value and keeps its id, name,
// state, limits, usage and allowlist. Requests are matched against the live
// config, so the old value stops working as soon as this returns.
func RegenerateApiKey(id string) (ApiKeyEntry, error) {
	cfgLock.Lock()
	defer cfgLock.Unlock()
	if cfg == nil {
		return ApiKeyEntry{}, errors.New("config not initialized")
	}
	idx := -1
	for i := range cfg.ApiKeys {
		if cfg.ApiKeys[i].ID == id {
			idx = i
			break
		}
	}
	if idx < 0 {
		return ApiKeyEntry{}, ErrApiKeyNotFound
	}
	next := ""
	for attempt := 0; attempt < regenerateApiKeyAttempts && next == ""; attempt++ {
		candidate := GenerateApiKeyValue()
		taken := false
		for j := range cfg.ApiKeys {
			if cfg.ApiKeys[j].Key == candidate {
				taken = true
				break
			}
		}
		if !taken {
			next = candidate
		}
	}
	if next == "" {
		return ApiKeyEntry{}, ErrApiKeyCollision
	}
	previous := cfg.ApiKeys[idx].Key
	cfg.ApiKeys[idx].Key = next
	if err := Save(); err != nil {
		cfg.ApiKeys[idx].Key = previous
		return ApiKeyEntry{}, err
	}
	out := cfg.ApiKeys[idx]
	out.AccountIDs = ApiKeyAccountIDs(out)
	return out, nil
}
