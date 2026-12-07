package proxy

import (
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"kiro-proxy/config"
)

type apiKeyView struct {
	ID            string  `json:"id"`
	Name          string  `json:"name,omitempty"`
	Key           string  `json:"key,omitempty"`
	KeyMasked     string  `json:"keyMasked"`
	Enabled       bool    `json:"enabled"`
	CreatedAt     int64   `json:"createdAt"`
	LastUsedAt    int64   `json:"lastUsedAt,omitempty"`
	TokenLimit    int64   `json:"tokenLimit,omitempty"`
	CreditLimit   float64 `json:"creditLimit,omitempty"`
	TokensUsed    int64   `json:"tokensUsed"`
	CreditsUsed   float64 `json:"creditsUsed"`
	RequestsCount int64   `json:"requestsCount"`
	// AccountIDs is always an array; empty means every account.
	AccountIDs      []string `json:"accountIds"`
	CallLimit       int64    `json:"callLimit,omitempty"`
	SuccessfulCalls int64    `json:"successfulCalls"`
	// AccountTags is always an array; its accounts join AccountIDs.
	AccountTags []string `json:"accountTags"`
	// AllowedModels is always an array; empty means every model.
	AllowedModels []string `json:"allowedModels"`
	RPMLimit      int      `json:"rpmLimit,omitempty"`
	ExpiresAt     int64    `json:"expiresAt,omitempty"`
	// Expired is true once ExpiresAt has passed; clients then get 401.
	Expired bool `json:"expired"`
	// RoutingMode is "inherit" or the key's own routing mode.
	RoutingMode string `json:"routingMode"`
}

// apiKeyLockoutCode marks a 409 for a change that would leave a proxy that
// requires API keys with no enabled key, so every client gets 401. Config
// checks it under the same lock as the write (config.ErrApiKeyLockout).
const apiKeyLockoutCode = "api_key_lockout"

func writeAPIKeyLockout(w http.ResponseWriter) {
	w.WriteHeader(http.StatusConflict)
	json.NewEncoder(w).Encode(map[string]string{"error": config.ErrApiKeyLockout.Error(), "code": apiKeyLockoutCode})
}

func toApiKeyView(entry config.ApiKeyEntry) apiKeyView {
	return apiKeyView{
		ID:            entry.ID,
		Name:          entry.Name,
		KeyMasked:     config.MaskApiKey(entry.Key),
		Enabled:       entry.Enabled,
		CreatedAt:     entry.CreatedAt,
		LastUsedAt:    entry.LastUsedAt,
		TokenLimit:    entry.TokenLimit,
		CreditLimit:   entry.CreditLimit,
		TokensUsed:    entry.TokensUsed,
		CreditsUsed:   entry.CreditsUsed,
		RequestsCount: entry.RequestsCount,

		AccountIDs:      apiKeyViewAccountIDs(entry),
		CallLimit:       entry.CallLimit,
		SuccessfulCalls: entry.SuccessfulCalls,
		AccountTags:     nonNilStrings(entry.AccountTags),
		AllowedModels:   nonNilStrings(entry.AllowedModels),
		RPMLimit:        entry.RPMLimit,
		ExpiresAt:       entry.ExpiresAt,
		Expired:         config.ApiKeyExpired(entry, time.Now()),
		RoutingMode:     apiKeyViewRoutingMode(entry.RoutingMode),
	}
}

// nonNilStrings is a copy of list that is [] rather than null in JSON.
func nonNilStrings(list []string) []string {
	return append([]string{}, list...)
}

// apiKeyViewRoutingMode shows a stored "" as "inherit".
func apiKeyViewRoutingMode(mode string) string {
	if mode == "" {
		return config.ApiKeyRoutingModeInherit
	}
	return mode
}

func apiKeyViewAccountIDs(entry config.ApiKeyEntry) []string {
	if ids := config.ApiKeyAccountIDs(entry); ids != nil {
		return ids
	}
	return []string{}
}

func toApiKeyDetailView(entry config.ApiKeyEntry) apiKeyView {
	view := toApiKeyView(entry)
	view.Key = entry.Key
	return view
}

func (h *Handler) apiListApiKeys(w http.ResponseWriter, _ *http.Request) {
	entries := config.ListApiKeys()
	out := make([]apiKeyView, len(entries))
	for i, entry := range entries {
		out[i] = toApiKeyView(entry)
	}
	json.NewEncoder(w).Encode(map[string]interface{}{"apiKeys": out})
}

func (h *Handler) apiGetApiKey(w http.ResponseWriter, _ *http.Request, id string) {
	entry := config.GetApiKeyEntry(id)
	if entry == nil {
		writeAdminError(w, http.StatusNotFound, codeAPIKeyNotFound, "API key not found")
		return
	}
	json.NewEncoder(w).Encode(toApiKeyDetailView(*entry))
}

type apiKeyCreateRequest struct {
	Name        string  `json:"name,omitempty"`
	Key         string  `json:"key,omitempty"`
	Enabled     *bool   `json:"enabled,omitempty"`
	TokenLimit  int64   `json:"tokenLimit,omitempty"`
	CreditLimit float64 `json:"creditLimit,omitempty"`

	AccountIDs []string `json:"accountIds,omitempty"`
	CallLimit  int64    `json:"callLimit,omitempty"`

	AccountTags   []string `json:"accountTags,omitempty"`
	AllowedModels []string `json:"allowedModels,omitempty"`
	RPMLimit      int      `json:"rpmLimit,omitempty"`
	ExpiresAt     int64    `json:"expiresAt,omitempty"`
	RoutingMode   string   `json:"routingMode,omitempty"`
}

func (h *Handler) apiCreateApiKey(w http.ResponseWriter, r *http.Request) {
	var req apiKeyCreateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeAdminError(w, http.StatusBadRequest, codeInvalidJSON, "Invalid JSON")
		return
	}

	enabled := true
	if req.Enabled != nil {
		enabled = *req.Enabled
	}
	keyValue := req.Key
	if keyValue == "" {
		keyValue = config.GenerateApiKeyValue()
	}

	entry, err := config.AddApiKey(config.ApiKeyEntry{
		Name:        req.Name,
		Key:         keyValue,
		Enabled:     enabled,
		TokenLimit:  req.TokenLimit,
		CreditLimit: req.CreditLimit,
		AccountIDs:  req.AccountIDs,
		CallLimit:   req.CallLimit,

		AccountTags:   req.AccountTags,
		AllowedModels: req.AllowedModels,
		RPMLimit:      req.RPMLimit,
		ExpiresAt:     req.ExpiresAt,
		RoutingMode:   req.RoutingMode,
	})
	if err != nil {
		writeAdminErr(w, http.StatusBadRequest, err, codeSaveFailed)
		return
	}

	publishEvent(eventAPIKeysChanged, entry.ID)
	json.NewEncoder(w).Encode(map[string]interface{}{
		"success": true,
		"id":      entry.ID,
		"key":     entry.Key,
		"apiKey":  toApiKeyView(entry),
	})
}

type apiKeyUpdateRequest struct {
	Name        *string  `json:"name,omitempty"`
	Key         *string  `json:"key,omitempty"`
	Enabled     *bool    `json:"enabled,omitempty"`
	TokenLimit  *int64   `json:"tokenLimit,omitempty"`
	CreditLimit *float64 `json:"creditLimit,omitempty"`
	// AccountIDs replaces the allowlist when present; [] binds the key to every account.
	AccountIDs *[]string `json:"accountIds,omitempty"`
	CallLimit  *int64    `json:"callLimit,omitempty"`
	// AccountTags and AllowedModels replace the list when present; [] clears it.
	AccountTags   *[]string `json:"accountTags,omitempty"`
	AllowedModels *[]string `json:"allowedModels,omitempty"`
	RPMLimit      *int      `json:"rpmLimit,omitempty"`
	// ExpiresAt 0 removes the expiry.
	ExpiresAt   *int64  `json:"expiresAt,omitempty"`
	RoutingMode *string `json:"routingMode,omitempty"`
}

func (h *Handler) apiUpdateApiKey(w http.ResponseWriter, r *http.Request, id string) {
	existing := config.GetApiKeyEntry(id)
	if existing == nil {
		writeAdminError(w, http.StatusNotFound, codeAPIKeyNotFound, "API key not found")
		return
	}

	var req apiKeyUpdateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeAdminError(w, http.StatusBadRequest, codeInvalidJSON, "Invalid JSON")
		return
	}

	patch := *existing
	// existing was read before the update takes the config lock. "" keeps the
	// stored value, so a key regenerated in between is not written back.
	patch.Key = ""
	if req.Name != nil {
		patch.Name = *req.Name
	}
	if req.Key != nil {
		patch.Key = *req.Key
	}
	if req.Enabled != nil {
		patch.Enabled = *req.Enabled
	}
	if req.TokenLimit != nil {
		patch.TokenLimit = *req.TokenLimit
	}
	if req.CreditLimit != nil {
		patch.CreditLimit = *req.CreditLimit
	}
	if req.AccountIDs != nil {
		patch.AccountIDs = *req.AccountIDs
	}
	if req.CallLimit != nil {
		patch.CallLimit = *req.CallLimit
	}
	if req.AccountTags != nil {
		patch.AccountTags = *req.AccountTags
	}
	if req.AllowedModels != nil {
		patch.AllowedModels = *req.AllowedModels
	}
	if req.RPMLimit != nil {
		patch.RPMLimit = *req.RPMLimit
	}
	if req.ExpiresAt != nil {
		patch.ExpiresAt = *req.ExpiresAt
	}
	if req.RoutingMode != nil {
		patch.RoutingMode = *req.RoutingMode
	}
	if err := config.UpdateApiKeyGuarded(id, patch); err != nil {
		if errors.Is(err, config.ErrApiKeyLockout) {
			writeAPIKeyLockout(w)
			return
		}
		writeAdminErr(w, http.StatusBadRequest, err, codeSaveFailed)
		return
	}
	updated := config.GetApiKeyEntry(id)
	if updated == nil {
		writeAdminError(w, http.StatusInternalServerError, codeInternalError, "failed to reload API key")
		return
	}
	publishEvent(eventAPIKeysChanged, id)
	json.NewEncoder(w).Encode(map[string]interface{}{
		"success": true,
		"apiKey":  toApiKeyView(*updated),
	})
}

func (h *Handler) apiDeleteApiKey(w http.ResponseWriter, _ *http.Request, id string) {
	if err := config.DeleteApiKeyGuarded(id); err != nil {
		if errors.Is(err, config.ErrApiKeyLockout) {
			writeAPIKeyLockout(w)
			return
		}
		writeAdminErr(w, http.StatusInternalServerError, err, codeSaveFailed)
		return
	}
	apiKeyRPM.forget(id)
	publishEvent(eventAPIKeysChanged, id)
	json.NewEncoder(w).Encode(map[string]bool{"success": true})
}

func (h *Handler) apiResetApiKeyUsage(w http.ResponseWriter, _ *http.Request, id string) {
	if err := config.ResetApiKeyUsage(id); err != nil {
		writeAdminErr(w, http.StatusNotFound, err, codeSaveFailed)
		return
	}
	publishEvent(eventAPIKeysChanged, id)
	updated := config.GetApiKeyEntry(id)
	if updated == nil {
		json.NewEncoder(w).Encode(map[string]bool{"success": true})
		return
	}
	json.NewEncoder(w).Encode(map[string]interface{}{
		"success": true,
		"apiKey":  toApiKeyView(*updated),
	})
}
