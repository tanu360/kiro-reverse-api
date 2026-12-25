package config

import (
	"errors"
	"path/filepath"
	"sync"
	"testing"
)

func TestApiKeyCRUDAndUsage(t *testing.T) {
	if err := Init(filepath.Join(t.TempDir(), "kiro.db")); err != nil {
		t.Fatalf("init config: %v", err)
	}

	created, err := AddApiKey(ApiKeyEntry{Name: "alpha", Key: "sk-alpha", Enabled: true, TokenLimit: 100})
	if err != nil {
		t.Fatalf("add key: %v", err)
	}
	if _, err := AddApiKey(ApiKeyEntry{Name: "dup", Key: "sk-alpha", Enabled: true}); err == nil {
		t.Fatalf("expected duplicate key to fail")
	}
	if found := FindApiKeyByValue("sk-alpha"); found == nil || found.ID != created.ID {
		t.Fatalf("FindApiKeyByValue failed: %#v", found)
	}
	if err := RecordApiKeyUsage(created.ID, 40, 1.5); err != nil {
		t.Fatalf("record usage: %v", err)
	}
	got := GetApiKeyEntry(created.ID)
	if got == nil || got.TokensUsed != 40 || got.CreditsUsed != 1.5 || got.RequestsCount != 1 || got.LastUsedAt == 0 {
		t.Fatalf("unexpected usage: %#v", got)
	}

	if err := UpdateApiKey(created.ID, ApiKeyEntry{Name: "renamed", Key: "sk-renamed", Enabled: false, CreditLimit: 3}); err != nil {
		t.Fatalf("update key: %v", err)
	}
	got = GetApiKeyEntry(created.ID)
	if got == nil || got.Name != "renamed" || got.Key != "sk-renamed" || got.Enabled || got.CreditLimit != 3 {
		t.Fatalf("unexpected updated key: %#v", got)
	}

	if err := ResetApiKeyUsage(created.ID); err != nil {
		t.Fatalf("reset usage: %v", err)
	}
	got = GetApiKeyEntry(created.ID)
	if got == nil || got.TokensUsed != 0 || got.CreditsUsed != 0 || got.RequestsCount != 0 {
		t.Fatalf("usage was not reset: %#v", got)
	}
	if err := DeleteApiKey(created.ID); err != nil {
		t.Fatalf("delete key: %v", err)
	}
	if GetApiKeyEntry(created.ID) != nil {
		t.Fatalf("expected key to be deleted")
	}
}

func TestApiKeyValidationRejectsNegativeLimits(t *testing.T) {
	if err := Init(filepath.Join(t.TempDir(), "kiro.db")); err != nil {
		t.Fatalf("init config: %v", err)
	}

	if _, err := AddApiKey(ApiKeyEntry{Name: "bad tokens", Key: "sk-token", Enabled: true, TokenLimit: -1}); err == nil {
		t.Fatalf("expected negative token limit to fail")
	}
	if _, err := AddApiKey(ApiKeyEntry{Name: "bad credits", Key: "sk-credit", Enabled: true, CreditLimit: -0.01}); err == nil {
		t.Fatalf("expected negative credit limit to fail")
	}

	created, err := AddApiKey(ApiKeyEntry{Name: "valid", Key: "sk-valid", Enabled: true, TokenLimit: 10, CreditLimit: 2})
	if err != nil {
		t.Fatalf("add key: %v", err)
	}
	if err := UpdateApiKey(created.ID, ApiKeyEntry{Name: "invalid", Key: "sk-valid", Enabled: true, TokenLimit: -5}); err == nil {
		t.Fatalf("expected negative token limit update to fail")
	}
	if err := UpdateApiKey(created.ID, ApiKeyEntry{Name: "invalid", Key: "sk-valid", Enabled: true, CreditLimit: -1}); err == nil {
		t.Fatalf("expected negative credit limit update to fail")
	}

	got := GetApiKeyEntry(created.ID)
	if got == nil || got.TokenLimit != 10 || got.CreditLimit != 2 || got.Name != "valid" {
		t.Fatalf("invalid update changed key: %#v", got)
	}
}

func TestApiKeyUpdateRejectsBlankKeyValue(t *testing.T) {
	if err := Init(filepath.Join(t.TempDir(), "kiro.db")); err != nil {
		t.Fatalf("init config: %v", err)
	}
	created, err := AddApiKey(ApiKeyEntry{Name: "valid", Key: "sk-valid", Enabled: true})
	if err != nil {
		t.Fatalf("add key: %v", err)
	}

	if err := UpdateApiKey(created.ID, ApiKeyEntry{Name: "blank", Key: "   ", Enabled: true}); err == nil {
		t.Fatalf("expected blank key update to fail")
	}

	got := GetApiKeyEntry(created.ID)
	if got == nil || got.Key != "sk-valid" || got.Name != "valid" {
		t.Fatalf("blank key update changed key: %#v", got)
	}
}

func TestApiKeyUsageReservationGuardsTokenLimit(t *testing.T) {
	if err := Init(filepath.Join(t.TempDir(), "kiro.db")); err != nil {
		t.Fatalf("init config: %v", err)
	}
	created, err := AddApiKey(ApiKeyEntry{Name: "limited", Key: "sk-limited", Enabled: true, TokenLimit: 10})
	if err != nil {
		t.Fatalf("add key: %v", err)
	}

	if err := ReserveApiKeyRequestUsage(created.ID, 7); err != nil {
		t.Fatalf("reserve usage: %v", err)
	}
	if err := ReserveApiKeyRequestUsage(created.ID, 4); err == nil {
		t.Fatalf("expected reservation beyond token limit to fail")
	}
	got := GetApiKeyEntry(created.ID)
	if got == nil || got.TokensUsed != 0 || got.RequestsCount != 0 {
		t.Fatalf("requests in progress were counted as used: %#v", got)
	}
	if err := FinalizeApiKeyUsageReservation(created.ID, 7, 6, 0.25); err != nil {
		t.Fatalf("finalize reservation: %v", err)
	}
	got = GetApiKeyEntry(created.ID)
	if got == nil || got.TokensUsed != 6 || got.CreditsUsed != 0.25 || got.RequestsCount != 1 || got.LastUsedAt == 0 {
		t.Fatalf("unexpected finalized usage: %#v", got)
	}
	if err := ReserveApiKeyRequestUsage(created.ID, 5); err == nil {
		t.Fatalf("expected projected token limit to fail")
	}
}

// A request cut off by a restart never releases its reservation, so none may reach the database.
func TestApiKeyReservationIsNotSaved(t *testing.T) {
	if err := Init(filepath.Join(t.TempDir(), "kiro.db")); err != nil {
		t.Fatalf("init config: %v", err)
	}
	created, err := AddApiKey(ApiKeyEntry{Key: "sk-restart", Enabled: true})
	if err != nil {
		t.Fatalf("add key: %v", err)
	}
	if err := ReserveApiKeyRequestUsage(created.ID, 500); err != nil {
		t.Fatalf("reserve: %v", err)
	}
	if err := RecordApiKeyUsage(created.ID, 40, 0); err != nil {
		t.Fatalf("save another request's usage: %v", err)
	}
	if err := Load(); err != nil {
		t.Fatalf("restart: %v", err)
	}
	if got := GetApiKeyEntry(created.ID); got == nil || got.TokensUsed != 40 {
		t.Fatalf("usage after a restart = %#v, want 40 tokens", got)
	}
}

func TestApiKeyRequestReservationChecksCreditLimitWithoutBlockingConcurrentRequests(t *testing.T) {
	if err := Init(filepath.Join(t.TempDir(), "kiro.db")); err != nil {
		t.Fatalf("init config: %v", err)
	}
	created, err := AddApiKey(ApiKeyEntry{Name: "credit", Key: "sk-credit", Enabled: true, CreditLimit: 2})
	if err != nil {
		t.Fatalf("add key: %v", err)
	}

	if err := ReserveApiKeyRequestUsage(created.ID, 1); err != nil {
		t.Fatalf("reserve request usage: %v", err)
	}
	if err := ReserveApiKeyRequestUsage(created.ID, 1); err != nil {
		t.Fatalf("reserve concurrent request usage: %v", err)
	}
	if err := FinalizeApiKeyUsageReservation(created.ID, 1, 1, 0.75); err != nil {
		t.Fatalf("finalize usage: %v", err)
	}
	got := GetApiKeyEntry(created.ID)
	if got == nil || got.CreditsUsed != 0.75 || got.RequestsCount != 1 || !got.Enabled {
		t.Fatalf("unexpected finalized credit usage: %#v", got)
	}
	if err := FinalizeApiKeyUsageReservation(created.ID, 1, 1, 1.25); err != nil {
		t.Fatalf("finalize second usage: %v", err)
	}
	got = GetApiKeyEntry(created.ID)
	if got == nil || got.CreditsUsed != 2 || got.RequestsCount != 2 || got.Enabled {
		t.Fatalf("expected credit limit to disable key after final usage: %#v", got)
	}
}

func TestApiKeyLockoutGuardHoldsUnderConcurrentDeletes(t *testing.T) {
	if err := Init(filepath.Join(t.TempDir(), "kiro.db")); err != nil {
		t.Fatalf("init config: %v", err)
	}
	var ids []string
	for _, key := range []string{"sk-one", "sk-two"} {
		entry, err := AddApiKey(ApiKeyEntry{Key: key, Enabled: true})
		if err != nil {
			t.Fatalf("add key: %v", err)
		}
		ids = append(ids, entry.ID)
	}
	require := true
	if err := UpdateSettingsPatchGuarded(&require, ""); err != nil {
		t.Fatalf("require keys: %v", err)
	}

	errs := make([]error, len(ids))
	var wg sync.WaitGroup
	for i, id := range ids {
		wg.Add(1)
		go func() {
			defer wg.Done()
			errs[i] = DeleteApiKeyGuarded(id)
		}()
	}
	wg.Wait()
	locked := 0
	for _, err := range errs {
		if errors.Is(err, ErrApiKeyLockout) {
			locked++
		} else if err != nil {
			t.Fatalf("delete: %v", err)
		}
	}
	if locked != 1 || CountEnabledApiKeys() != 1 {
		t.Fatalf("lockouts %d, enabled keys left %d; want 1 and 1", locked, CountEnabledApiKeys())
	}

	last := ListApiKeys()[0]
	last.Enabled = false
	if err := UpdateApiKeyGuarded(last.ID, last); !errors.Is(err, ErrApiKeyLockout) {
		t.Fatalf("disabling the last key: err = %v, want ErrApiKeyLockout", err)
	}
	off := false
	if err := UpdateSettingsPatchGuarded(&off, ""); err != nil {
		t.Fatalf("stop requiring keys: %v", err)
	}
	if err := UpdateApiKeyGuarded(last.ID, last); err != nil {
		t.Fatalf("disable once keys are optional: %v", err)
	}
	if err := UpdateSettingsPatchGuarded(&require, "new-password-1234"); !errors.Is(err, ErrApiKeyLockout) {
		t.Fatalf("requiring keys with none enabled: err = %v, want ErrApiKeyLockout", err)
	}
	if IsApiKeyRequired() || GetPassword() == "new-password-1234" {
		t.Fatalf("a refused settings patch saved part of itself")
	}
}

// FindApiKeyByValue compares hashes over every key (no early exit on a byte mismatch); it must
// still find exactly the key sent, and nothing for a near miss or a prefix.
func TestFindApiKeyByValueMatchesOnlyTheExactValue(t *testing.T) {
	if err := Init(filepath.Join(t.TempDir(), "kiro.db")); err != nil {
		t.Fatalf("init config: %v", err)
	}
	first, err := AddApiKey(ApiKeyEntry{Name: "first", Key: "sk-0123456789abcdef", Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	second, err := AddApiKey(ApiKeyEntry{Name: "second", Key: "sk-fedcba9876543210", Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	for value, want := range map[string]string{
		first.Key:             first.ID,
		second.Key:            second.ID,
		"sk-0123456789abcdee": "",
		"sk-0123456789abcde":  "",
		first.Key + "0":       "",
		"":                    "",
	} {
		got := ""
		if entry := FindApiKeyByValue(value); entry != nil {
			got = entry.ID
		}
		if got != want {
			t.Errorf("FindApiKeyByValue(%q) = %q, want %q", value, got, want)
		}
	}

	// A restored backup can hold two keys with one value; the first still wins, as before.
	cfgLock.Lock()
	cfg.ApiKeys = append(cfg.ApiKeys, ApiKeyEntry{ID: "dup", Name: "dup", Key: first.Key, Enabled: true})
	cfgLock.Unlock()
	if entry := FindApiKeyByValue(first.Key); entry == nil || entry.ID != first.ID {
		t.Fatalf("duplicate value: FindApiKeyByValue = %+v, want %s", entry, first.ID)
	}
}
