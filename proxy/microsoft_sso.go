package proxy

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	"kiro-proxy/auth"
	"kiro-proxy/config"
	"kiro-proxy/logger"

	"github.com/google/uuid"
)

const (
	microsoftSelectionTTL     = 10 * time.Minute
	microsoftMaxSelections    = 64
	microsoftCanceledTTL      = 10 * time.Minute
	microsoftMaxCanceled      = 128
	microsoftDiscoveryTimeout = 30 * time.Second
)

var (
	errMicrosoftSSOCanceled   = errors.New("this Microsoft SSO login was canceled")
	errMicrosoftAccountExists = errors.New("this Microsoft account is already added")
	errProfileNotOffered      = errors.New("profileArn was not offered for this credential")
	errMicrosoftTooManyChoice = &auth.FlowError{
		Code: auth.CodeMicrosoftTooManySessions,
		Text: "too many pending Microsoft profile selections; cancel one and try again",
	}
)

// microsoftFlows holds what lives between the last SSO callback and the saved
// account: in-flight profile discoveries, profile choices waiting on the
// operator, and tombstones for canceled sessions. One mutex covers all three,
// and it is held across the final "not canceled?" check and UpsertAccount, so a
// cancel can never lose the race against a save.
type microsoftFlows struct {
	mu          sync.Mutex
	discoveries map[string]context.CancelFunc
	selections  map[string]*microsoftSelection
	canceled    map[string]time.Time
}

type microsoftSelection struct {
	sessionID string
	account   config.Account
	profiles  []KiroProfile
	expiresAt time.Time
}

var microsoftSSOFlows = newMicrosoftFlows()

func newMicrosoftFlows() *microsoftFlows {
	return &microsoftFlows{
		discoveries: make(map[string]context.CancelFunc),
		selections:  make(map[string]*microsoftSelection),
		canceled:    make(map[string]time.Time),
	}
}

// beginDiscovery refuses a canceled session and a second concurrent
// completion of the same session.
func (f *microsoftFlows) beginDiscovery(parent context.Context, sessionID string) (context.Context, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.canceledLocked(sessionID, time.Now()) || f.discoveries[sessionID] != nil {
		return nil, false
	}
	ctx, cancel := context.WithTimeout(parent, microsoftDiscoveryTimeout)
	f.discoveries[sessionID] = cancel
	return ctx, true
}

func (f *microsoftFlows) endDiscovery(sessionID string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if cancel := f.discoveries[sessionID]; cancel != nil {
		cancel()
		delete(f.discoveries, sessionID)
	}
}

func (f *microsoftFlows) canceledLocked(sessionID string, now time.Time) bool {
	expiry, ok := f.canceled[sessionID]
	return ok && now.Before(expiry)
}

func (f *microsoftFlows) cancel(sessionID, selectionID string) {
	now := time.Now()
	f.mu.Lock()
	defer f.mu.Unlock()
	if sel := f.selections[selectionID]; sel != nil && sessionID == "" {
		sessionID = sel.sessionID
	}
	delete(f.selections, selectionID)
	if sessionID == "" {
		return
	}
	for id, sel := range f.selections {
		if sel.sessionID == sessionID {
			delete(f.selections, id)
		}
	}
	if cancel := f.discoveries[sessionID]; cancel != nil {
		cancel()
	}
	for id, expiry := range f.canceled {
		if !now.Before(expiry) {
			delete(f.canceled, id)
		}
	}
	if len(f.canceled) >= microsoftMaxCanceled {
		oldestID, oldest := "", time.Time{}
		for id, expiry := range f.canceled {
			if oldestID == "" || expiry.Before(oldest) {
				oldestID, oldest = id, expiry
			}
		}
		delete(f.canceled, oldestID)
	}
	f.canceled[sessionID] = now.Add(microsoftCanceledTTL)
	auth.CancelMicrosoftSSOLogin(sessionID)
}

func (f *microsoftFlows) storeSelectionLocked(sessionID string, account config.Account, profiles []KiroProfile, now time.Time) (string, error) {
	for id, sel := range f.selections {
		if !now.Before(sel.expiresAt) {
			delete(f.selections, id)
		}
	}
	if len(f.selections) >= microsoftMaxSelections {
		return "", errMicrosoftTooManyChoice
	}
	id := uuid.NewString()
	f.selections[id] = &microsoftSelection{
		sessionID: sessionID,
		account:   account,
		profiles:  append([]KiroProfile(nil), profiles...),
		expiresAt: now.Add(microsoftSelectionTTL),
	}
	return id, nil
}

// saveAccountLocked saves one finished login unless its session was canceled.
// A login of an Entra user that is already stored refreshes that account
// (updated is true) instead of adding a second copy of one quota.
func (f *microsoftFlows) saveAccountLocked(sessionID string, account config.Account) (config.Account, bool, error) {
	if f.canceledLocked(sessionID, time.Now()) {
		return config.Account{}, false, errMicrosoftSSOCanceled
	}
	return config.UpsertAccount(account)
}

// addAccountLocked is saveAccountLocked for a caller that needs only the error.
func (f *microsoftFlows) addAccountLocked(sessionID string, account config.Account) error {
	_, _, err := f.saveAccountLocked(sessionID, account)
	return err
}

func writeMicrosoftAddError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, errMicrosoftSSOCanceled), errors.Is(err, errMicrosoftAccountExists):
		writeAdminErr(w, http.StatusConflict, err, codeInternalError)
	default:
		writeAdminErr(w, http.StatusInternalServerError, err, codeSaveFailed)
	}
}

// microsoftWarning is the note a saved login carries: the English text, and the
// code and upstream detail the admin UI translates it by.
type microsoftWarning struct {
	text, code, detail string
}

func (h *Handler) writeMicrosoftAdded(w http.ResponseWriter, account config.Account, warning microsoftWarning) {
	h.writeMicrosoftSaved(w, account, warning, false)
}

// writeMicrosoftSaved answers a saved login; updated is a login that refreshed
// an account already stored.
func (h *Handler) writeMicrosoftSaved(w http.ResponseWriter, account config.Account, warning microsoftWarning, updated bool) {
	h.accountsSaved("new account", account)
	//! An update keeps the stored profile when this login could not resolve one, so nothing is pending.
	if updated && warning.code == codeMicrosoftProfilePending && strings.TrimSpace(account.ProfileArn) != "" {
		warning = microsoftWarning{}
	}
	if warning.text != "" {
		logger.Warnf("[MicrosoftSSO] %s: %s", account.Email, warning.text)
	} else if updated {
		logger.Infof("[MicrosoftSSO] Updated %s (region %s)", account.Email, account.Region)
	} else {
		logger.Infof("[MicrosoftSSO] Added %s (region %s)", account.Email, account.Region)
	}
	response := map[string]interface{}{
		"success": true,
		"stage":   "complete",
		"account": accountSavedRef(account, updated),
	}
	if warning.text != "" {
		response["warning"] = warning.text
		response["warningCode"] = warning.code
		if warning.detail != "" {
			response["warningDetail"] = warning.detail
		}
	}
	json.NewEncoder(w).Encode(response)
}

func (h *Handler) apiStartMicrosoftSSO(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ReloginAccountID string `json:"reloginAccountId"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil && err != io.EOF {
		writeAdminError(w, http.StatusBadRequest, codeInvalidJSON, "Invalid JSON")
		return
	}
	if req.ReloginAccountID != "" && !reloginTargetOK(w, req.ReloginAccountID) {
		return
	}
	sessionID, authorizeURL, expiresIn, err := auth.StartMicrosoftSSOLogin()
	if err != nil {
		writeAdminErr(w, http.StatusInternalServerError, err, codeInternalError)
		return
	}
	response := map[string]interface{}{
		"sessionId":    sessionID,
		"authorizeUrl": authorizeURL,
		"expiresIn":    expiresIn,
		"stage":        "kiro",
	}
	if req.ReloginAccountID != "" {
		reloginSessions.bind(sessionID, req.ReloginAccountID)
		response["reloginAccountId"] = req.ReloginAccountID
	}
	json.NewEncoder(w).Encode(response)
}

// apiCompleteMicrosoftSSO takes one pasted callback URL. The Kiro portal
// callback yields the Microsoft authorize URL; the Microsoft callback yields
// the credential, which is saved once its Kiro profile is known.
func (h *Handler) apiCompleteMicrosoftSSO(w http.ResponseWriter, r *http.Request) {
	var req struct {
		SessionID   string `json:"sessionId"`
		CallbackURL string `json:"callbackUrl"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 32<<10)
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeAdminError(w, http.StatusBadRequest, codeInvalidJSON, "Invalid JSON")
		return
	}
	sessionID := strings.TrimSpace(req.SessionID)
	if sessionID == "" || strings.TrimSpace(req.CallbackURL) == "" {
		writeAdminError(w, http.StatusBadRequest, auth.CodeInvalidCallbackURL, "sessionId and callbackUrl are required")
		return
	}

	progress, err := auth.ContinueMicrosoftSSOLogin(sessionID, req.CallbackURL)
	if err != nil {
		writeAdminErr(w, http.StatusBadRequest, err, codeMicrosoftSignInFailed)
		return
	}
	if progress.AuthorizationURL != "" {
		json.NewEncoder(w).Encode(map[string]interface{}{
			"success":      true,
			"stage":        "microsoft",
			"authorizeUrl": progress.AuthorizationURL,
		})
		return
	}
	if progress.Result == nil {
		writeAdminError(w, http.StatusInternalServerError, auth.CodeMicrosoftTokenFailed, "Microsoft SSO returned no credential")
		return
	}

	result := progress.Result
	account := config.Account{
		ID:            auth.GenerateAccountID(),
		Email:         result.Email,
		UserId:        result.UserID,
		AccessToken:   result.AccessToken,
		RefreshToken:  result.RefreshToken,
		ClientID:      result.ClientID,
		AuthMethod:    auth.MicrosoftSSOAuthMethod,
		Provider:      auth.MicrosoftSSOProvider,
		Region:        "us-east-1",
		ExpiresAt:     result.ExpiresAt,
		Enabled:       true,
		MachineId:     config.GenerateMachineId(),
		TokenEndpoint: result.TokenEndpoint,
		IssuerURL:     result.IssuerURL,
		Scopes:        result.Scopes,
	}

	flows := microsoftSSOFlows
	ctx, ok := flows.beginDiscovery(r.Context(), sessionID)
	if !ok {
		writeAdminErr(w, http.StatusConflict, errMicrosoftSSOCanceled, auth.CodeMicrosoftCanceled)
		return
	}
	profiles, profileErr := DiscoverKiroProfiles(ctx, &account)
	flows.endDiscovery(sessionID)
	if r.Context().Err() != nil {
		return
	}

	flows.mu.Lock()
	defer flows.mu.Unlock()
	if flows.canceledLocked(sessionID, time.Now()) {
		writeAdminErr(w, http.StatusConflict, errMicrosoftSSOCanceled, auth.CodeMicrosoftCanceled)
		return
	}
	if len(profiles) > 1 {
		selectionID, err := flows.storeSelectionLocked(sessionID, account, profiles, time.Now())
		if err != nil {
			writeAdminErr(w, http.StatusServiceUnavailable, err, codeInternalError)
			return
		}
		json.NewEncoder(w).Encode(map[string]interface{}{
			"success":     true,
			"stage":       "profile",
			"selectionId": selectionID,
			"profiles":    profiles,
		})
		return
	}
	var warning microsoftWarning
	if len(profiles) == 1 {
		account.ProfileArn = profiles[0].ARN
	} else {
		//! The credential is good; request-time resolution retries the profile, so keep the login.
		warning = microsoftWarning{
			text: "The account was added, but its Kiro profile could not be resolved yet",
			code: codeMicrosoftProfilePending,
		}
		if profileErr != nil {
			warning.text += ": " + profileErr.Error()
			warning.detail = profileErr.Error()
		}
	}
	if target := reloginSessions.target(sessionID); target != "" {
		reloginSessions.forget(sessionID)
		h.writeReloginFlowsLocked(w, r, target, account, microsoftWarningFields(map[string]interface{}{"stage": "complete"}, warning))
		return
	}
	stored, updated, err := flows.saveAccountLocked(sessionID, account)
	if err != nil {
		writeMicrosoftAddError(w, err)
		return
	}
	h.writeMicrosoftSaved(w, stored, warning, updated)
}

func (h *Handler) apiSelectMicrosoftSSOProfile(w http.ResponseWriter, r *http.Request) {
	var req struct {
		SelectionID string `json:"selectionId"`
		ProfileARN  string `json:"profileArn"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeAdminError(w, http.StatusBadRequest, codeInvalidJSON, "Invalid JSON")
		return
	}
	selectionID := strings.TrimSpace(req.SelectionID)
	profileARN := strings.TrimSpace(req.ProfileARN)

	flows := microsoftSSOFlows
	flows.mu.Lock()
	defer flows.mu.Unlock()
	sel := flows.selections[selectionID]
	if sel == nil || !time.Now().Before(sel.expiresAt) {
		delete(flows.selections, selectionID)
		writeAdminError(w, http.StatusBadRequest, auth.CodeSSOSessionExpired, "Microsoft profile selection not found or expired")
		return
	}
	//! Only an ARN Kiro listed for this token may be pinned; the client cannot name an arbitrary one.
	offered := false
	for _, profile := range sel.profiles {
		if profile.ARN == profileARN {
			offered = true
			break
		}
	}
	if !offered {
		writeAdminError(w, http.StatusBadRequest, codeProfileNotAvailable, "Selected Kiro profile was not offered for this login")
		return
	}

	account := sel.account
	account.ProfileArn = profileARN
	if target := reloginSessions.target(sel.sessionID); target != "" && !flows.canceledLocked(sel.sessionID, time.Now()) {
		//! Marks the admin's pick, so it wins over a pinned profile (see mergeRelogin).
		account.ProfileArnPinned = true
		if h.writeReloginFlowsLocked(w, r, target, account, map[string]interface{}{"stage": "complete"}) {
			delete(flows.selections, selectionID)
			reloginSessions.forget(sel.sessionID)
		}
		return
	}
	stored, updated, err := flows.saveAccountLocked(sel.sessionID, account)
	if err != nil {
		if errors.Is(err, errMicrosoftSSOCanceled) {
			delete(flows.selections, selectionID)
		}
		writeMicrosoftAddError(w, err)
		return
	}
	delete(flows.selections, selectionID)
	h.writeMicrosoftSaved(w, stored, microsoftWarning{}, updated)
}

func (h *Handler) apiCancelMicrosoftSSO(w http.ResponseWriter, r *http.Request) {
	var req struct {
		SessionID   string `json:"sessionId"`
		SelectionID string `json:"selectionId"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil && err != io.EOF {
		writeAdminError(w, http.StatusBadRequest, codeInvalidJSON, "Invalid JSON")
		return
	}
	microsoftSSOFlows.cancel(strings.TrimSpace(req.SessionID), strings.TrimSpace(req.SelectionID))
	reloginSessions.forget(strings.TrimSpace(req.SessionID))
	json.NewEncoder(w).Encode(map[string]bool{"success": true})
}

var microsoftImportAliases = map[string]bool{
	"external_idp": true, "external-idp": true, "external": true,
	"microsoft": true, "m365": true, "office365": true,
	"azure": true, "azuread": true, "azure-ad": true, "azure_ad": true,
	"entra": true, "entra-id": true,
}

// isMicrosoftImport reports whether an imported credential belongs to Entra.
// An explicit method or provider decides it. With neither set, Entra-only
// fields decide it: a tenant endpoint, or one that Kiro Account Manager's
// userId or the access token's issuer lets us rebuild.
func isMicrosoftImport(method, provider, tokenEndpoint, issuerURL, userID, clientID, accessToken string) bool {
	method = strings.ToLower(strings.TrimSpace(method))
	provider = strings.ToLower(strings.TrimSpace(provider))
	if microsoftImportAliases[method] || microsoftImportAliases[provider] {
		return true
	}
	if method != "" || provider != "" {
		return false
	}
	if strings.TrimSpace(tokenEndpoint) != "" || strings.TrimSpace(issuerURL) != "" {
		return true
	}
	derived, _, _ := auth.DeriveExternalIdpEndpoints(userID, clientID, accessToken)
	return derived != ""
}

// completeMicrosoftImport fills the token endpoint, issuer and scopes an
// import left out, then validates the set before any refresh token is sent.
func completeMicrosoftImport(account *config.Account, userID, accessToken, tokenEndpoint, issuerURL, scopes string) error {
	clientID := strings.TrimSpace(account.ClientID)
	tokenEndpoint = strings.TrimSpace(tokenEndpoint)
	issuerURL = strings.TrimRight(strings.TrimSpace(issuerURL), "/")
	scopes = strings.TrimSpace(scopes)

	derivedEndpoint, derivedIssuer, derivedScopes := auth.DeriveExternalIdpEndpoints(userID, clientID, accessToken)
	if issuerURL == "" {
		issuerURL = derivedIssuer
	}
	if issuerURL == "" && tokenEndpoint != "" {
		if endpoint, issuer, fromEndpoint := auth.ExternalIdpConfigurationFromTokenEndpoint(tokenEndpoint, clientID); endpoint != "" {
			tokenEndpoint, issuerURL = endpoint, issuer
			if scopes == "" {
				scopes = fromEndpoint
			}
		}
	}
	if issuerURL != "" {
		endpoint, issuer, fromIssuer := auth.ExternalIdpConfigurationFromIssuer(issuerURL, clientID)
		if tokenEndpoint == "" {
			tokenEndpoint = endpoint
		}
		if issuer != "" {
			issuerURL = issuer
		}
		if scopes == "" {
			scopes = fromIssuer
		}
	}
	if tokenEndpoint == "" {
		tokenEndpoint = derivedEndpoint
	}
	if scopes == "" {
		scopes = derivedScopes
	}
	normalized, err := auth.NormalizeExternalIdpScopes(scopes, clientID)
	if err != nil {
		return err
	}
	if err := auth.ValidateExternalIdpConfiguration(clientID, tokenEndpoint, issuerURL, normalized); err != nil {
		return err
	}
	account.ClientID = clientID
	account.ClientSecret = ""
	account.TokenEndpoint = tokenEndpoint
	account.IssuerURL = issuerURL
	account.Scopes = normalized
	return nil
}

func verifyOfferedProfile(ctx context.Context, account *config.Account, profileArn string) error {
	ctx, cancel := context.WithTimeout(ctx, microsoftDiscoveryTimeout)
	defer cancel()
	profiles, err := DiscoverKiroProfiles(ctx, account)
	if err != nil {
		return &profileVerifyError{err: err}
	}
	for _, profile := range profiles {
		if profile.ARN == profileArn {
			return nil
		}
	}
	return errProfileNotOffered
}
