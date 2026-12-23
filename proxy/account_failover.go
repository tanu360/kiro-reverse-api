package proxy

import (
	"context"
	"errors"
	"kiro-proxy/auth"
	"kiro-proxy/config"
	"kiro-proxy/logger"
	"kiro-proxy/pool"
	"kiro-proxy/proxypool"
	"net/http"
	"strings"
	"time"
)

type requestRetryPlan struct {
	maxPerAccount int
	maxPerRequest int
	backoff       pool.RetryConfig
}

func newRequestRetryPlan() requestRetryPlan {
	maxPerAccount, maxPerRequest, baseDelayMs, maxDelayMs := config.GetRetryConfig()
	if maxPerAccount < 1 {
		maxPerAccount = 1
	}
	if maxPerRequest < 1 {
		maxPerRequest = 1
	}
	return requestRetryPlan{
		maxPerAccount: maxPerAccount,
		maxPerRequest: maxPerRequest,
		backoff: pool.RetryConfig{
			MaxPerAccount: maxPerAccount,
			MaxPerRequest: maxPerRequest,
			BaseDelay:     time.Duration(baseDelayMs) * time.Millisecond,
			MaxDelay:      time.Duration(maxDelayMs) * time.Millisecond,
		},
	}
}

// endsFailover reports whether err ends the request's account failover: a client error that
// every account would get the same way. Kiro refusing the model for one account
// (isModelRefusal) does not end it, since another account may serve that model.
func endsFailover(err error) bool {
	return isUpstreamClientError(err) && !isModelRefusal(err)
}

// isModelRefusal is Kiro's 400 INVALID_MODEL_ID, or its refusal of a model the account has no
// access to (restrictedModelError): this account cannot use the requested model.
// The pool only knows an account's models from its last listing, and lets every model through
// while that list is unknown, so a refusal can come from one account while others serve it.
func isModelRefusal(err error) bool {
	var client *upstreamClientError
	return errors.As(err, &client) &&
		(strings.Contains(client.message, "INVALID_MODEL_ID") || strings.HasPrefix(client.message, restrictedModelText))
}

func (rp requestRetryPlan) canRetrySameAccount(err error, accountAttempt, totalAttempts int) bool {
	if isUpstreamClientError(err) || isNoHealthyProxyError(err) || isOutboundProxyFailure(err) {
		return false
	}
	if err == nil || accountAttempt+1 >= rp.maxPerAccount || totalAttempts >= rp.maxPerRequest || isContextCanceledError(err) {
		return false
	}
	return isStreamIntegrityError(err) || !isTerminalAccountError(err)
}

func (rp requestRetryPlan) shouldBackoffBeforeNextAccount(err error, totalAttempts int) bool {
	if isUpstreamClientError(err) || isNoHealthyProxyError(err) || isOutboundProxyFailure(err) {
		return false
	}
	if err == nil || totalAttempts >= rp.maxPerRequest || isContextCanceledError(err) {
		return false
	}
	return isStreamIntegrityError(err) || !isTerminalAccountError(err)
}

// isOutboundProxyFailure is a try that failed at the account's own or the global proxy.
func isOutboundProxyFailure(err error) bool {
	_, ok := outboundProxyFailure(err)
	return ok
}

func isContextCanceledError(err error) bool {
	//! Only client cancellation counts; an HTTP client timeout is still an upstream failure.
	return errors.Is(err, context.Canceled)
}

// isTerminalAccountError reports a failure that ends the account's tries for this request.
func isTerminalAccountError(err error) bool {
	msg := err.Error()
	return isSuspensionError(err) ||
		isQuotaError(err) ||
		isOverageErrorMessage(msg) ||
		isProfileUnavailableErrorMessage(msg) ||
		isAuthError(err)
}

func (rp requestRetryPlan) waitBeforeRetry(ctx context.Context, totalAttempts int) {
	delay := rp.backoff.CalculateBackoff(totalAttempts - 1)
	if delay > 0 {
		_ = streamRetryWait(ctx, delay)
	}
}

// isQuotaError reports a throttle or spent credits. An answer read whole is judged by its status,
// as in isAuthError.
func isQuotaError(err error) bool {
	var answer *kiroHTTPError
	if errors.As(err, &answer) {
		return answer.status == http.StatusTooManyRequests || isUsageQuotaExhaustedMessage(answer.body)
	}
	var refresh *auth.RefreshError
	if errors.As(err, &refresh) {
		return refresh.Status == http.StatusTooManyRequests
	}
	return isQuotaErrorMessage(err.Error())
}

func isQuotaErrorMessage(msg string) bool {
	//! A bare substring match let request ids like 74291abc read as a 429.
	return hasStandaloneNumber(msg, "429") ||
		strings.Contains(strings.ToLower(msg), "quota") ||
		isUsageQuotaExhaustedMessage(msg)
}

func hasStandaloneNumber(s, number string) bool {
	for offset := 0; ; {
		idx := strings.Index(s[offset:], number)
		if idx < 0 {
			return false
		}
		start, end := offset+idx, offset+idx+len(number)
		if (start == 0 || !isASCIIAlphaNumeric(s[start-1])) && (end == len(s) || !isASCIIAlphaNumeric(s[end])) {
			return true
		}
		offset = end
	}
}

func isASCIIAlphaNumeric(b byte) bool {
	return (b >= '0' && b <= '9') || (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z')
}

func isOverageErrorMessage(msg string) bool {
	msg = strings.ToLower(msg)
	return strings.Contains(msg, "402") && strings.Contains(msg, "overage")
}

func isProfileUnavailableErrorMessage(msg string) bool {
	msg = strings.ToLower(msg)
	return strings.Contains(msg, "no available kiro profile")
}

// isAuthError reports an error that proves the account's token bad. An answer read whole is
// judged by its status: its body repeats request text and IDs, so a 400 holding "invalid" or a
// 500 with 401 in its request ID says nothing about the token.
func isAuthError(err error) bool {
	var answer *kiroHTTPError
	if errors.As(err, &answer) {
		//! An HTML page is a firewall's or a proxy's answer, not Kiro's.
		return (answer.status == http.StatusUnauthorized || answer.status == http.StatusForbidden) &&
			!isVersionGateMessage(answer.body) && !auth.IsHTMLBody(answer.body)
	}
	var refresh *auth.RefreshError
	if errors.As(err, &refresh) {
		return refresh.LoginDead()
	}
	//! The token had opened the stream by then, and the text may name a tool like check_unauthorized.
	if errors.Is(err, errKiroEventStreamUpstream) {
		return false
	}
	return isAuthErrorMessage(err.Error())
}

// isVersionGateMessage reports Kiro's refusal of an old client version. It is not an auth
// failure: banning on it disables the account for good and hides "update the client version"
// behind a 503.
func isVersionGateMessage(msg string) bool {
	msg = strings.ToLower(msg)
	return strings.Contains(msg, "feature_not_supported") || strings.Contains(msg, "no longer supported")
}

func isAuthErrorMessage(msg string) bool {
	if isVersionGateMessage(msg) {
		return false
	}
	msg = strings.ToLower(msg)
	return strings.Contains(msg, "http 401") ||
		strings.Contains(msg, "http 403") ||
		strings.Contains(msg, "unauthorized") ||
		strings.Contains(msg, "forbidden") ||
		strings.Contains(msg, "authentication failed") ||
		strings.Contains(msg, "token invalid") ||
		strings.Contains(msg, "token expired") ||
		strings.Contains(msg, "invalid_grant") ||
		strings.Contains(msg, "access token expired") ||
		strings.Contains(msg, "refresh token expired")
}

// Ban reasons the proxy writes. Self-heal keys on them: it may lift an auth ban
// it set itself, never a Kiro suspension.
const (
	banReasonSuspended  = "AWS temporarily suspended - unusual user activity detected"
	banReasonAuthFailed = "Authentication failed - token invalid or expired"
)

func (h *Handler) disableAccount(account *config.Account, banStatus, banReason string) {
	if account == nil {
		return
	}

	changed, err := banAccount(account.ID, banStatus, banReason)
	if err != nil {
		logger.Warnf("[AccountFailover] Failed to disable %s: %v", account.Email, err)
		return
	}
	if !changed {
		return
	}

	logger.Warnf("[AccountFailover] Disabled %s: %s", account.Email, banReason)
	h.pool.Reload()
}

func (h *Handler) disableAccountOverage(account *config.Account) {
	if account == nil {
		return
	}

	snap, fetchErr := FetchOverageStatus(account)
	if fetchErr != nil {
		logger.Warnf("[AccountFailover] Failed to refresh overage status for %s: %v", account.Email, fetchErr)
		return
	}
	if persistErr := PersistOverageSnapshot(account.ID, snap); persistErr != nil {
		logger.Warnf("[AccountFailover] Failed to persist overage snapshot for %s: %v", account.Email, persistErr)
		return
	}

	logger.Warnf("[AccountFailover] Refreshed overage status for %s after upstream overage limit error: %s", account.Email, snap.Status)
	h.pool.Reload()
}

// handleBackgroundAccountFailure records only failures that prove an account
// cannot serve at all. Background housekeeping sees errors no client ever saw, so
// anything transient must stay out of the pool; otherwise a model listing that
// hiccups pulls an account real traffic would still succeed on.
func (h *Handler) handleBackgroundAccountFailure(account *config.Account, err error) {
	if err == nil || isUpstreamTransportError(err) || !isTerminalAccountError(err) {
		return
	}
	//! Bans reach admin pages through the config hook and cooldowns through the pool's.
	h.handleAccountFailure(account, err)
}

// handleAttemptFailure is handleAccountFailure for a failed attempt at model: a model Kiro
// refused for the account is kept away from it until its next model listing, so later picks
// skip it. The request moves on to another account either way (endsFailover).
func (h *Handler) handleAttemptFailure(account *config.Account, model string, err error) {
	if account != nil && isModelRefusal(err) {
		logger.Warnf("[AccountFailover] Kiro refused model %s for %s; trying another account", model, account.Email)
		h.pool.MarkModelRefused(account.ID, model)
		return
	}
	h.handleAccountFailure(account, err)
}

func (h *Handler) handleAccountFailure(account *config.Account, err error) {
	//! A client disconnect or an upstream stream hiccup says nothing about the account's health.
	if account == nil || err == nil || isUpstreamClientError(err) || isStreamIntegrityError(err) || isContextCanceledError(err) {
		return
	}
	//! A pool proxy that failed to connect moved the account already; the account itself is fine.
	if proxypool.IsProxyError(err) {
		return
	}
	//! No HTTP answer came back, so nothing proves the token bad: an own or global proxy's CONNECT
	//! "Forbidden" or SOCKS "authentication failed" is the proxy's word, and the error text also
	//! repeats the URL, whose profile ARN digits can read as a 401 or a 429. Cool the account only.
	if isUpstreamTransportError(err) {
		h.pool.RecordError(account.ID, false)
		return
	}

	errMsg := err.Error()
	switch {
	//! First: a suspension sent as a 429 read as a throttle, and the account came back after a
	//! short cooldown to fail again.
	case isSuspensionError(err):
		h.disableAccount(account, "BANNED", banReasonSuspended)
	case isOverageErrorMessage(errMsg):
		h.disableAccountOverage(account)
		h.pool.RecordError(account.ID, false)
	case isQuotaError(err):
		var quota *upstreamQuotaError
		switch {
		case errors.As(err, &quota) && quota.throttled:
			h.pool.RecordThrottleError(account.ID, quota.retryFor)
		case errors.As(err, &quota):
			h.pool.RecordQuotaError(account.ID, quota.retryFor)
		case isUsageQuotaExhaustedMessage(errMsg):
			h.pool.RecordError(account.ID, true)
		default:
			h.pool.RecordThrottleError(account.ID, 0)
		}
	case isProfileUnavailableErrorMessage(errMsg):
		h.pool.RecordError(account.ID, false)
	case isAuthError(err) && regionOverrideMismatch(account):
		//! The override, not the token, may be what failed: cool the account instead of banning it.
		logger.Warnf("[AccountFailover] %s failed auth under a region override that does not match it; not disabling it", account.Email)
		h.pool.RecordError(account.ID, false)
	case isAuthError(err):
		h.disableAccount(account, "BANNED", banReasonAuthFailed)
	default:
		h.pool.RecordError(account.ID, false)
	}
}
