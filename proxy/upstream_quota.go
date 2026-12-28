package proxy

import (
	"context"
	"errors"
	"kiro-proxy/proxypool"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type upstreamClientError struct {
	status  int
	message string
}

func (e *upstreamClientError) Error() string { return e.message }
func isUpstreamClientError(err error) bool   { var e *upstreamClientError; return errors.As(err, &e) }
func isClientHTTPStatus(status int) bool {
	return status >= 400 && status < 500 && status != 401 && status != 402 && status != 403 && status != 429
}

type upstreamQuotaError struct {
	message  string
	retryFor time.Duration
	//! throttled marks a transient rate limit; only real usage exhaustion benches an account for days.
	throttled bool
}

func (e *upstreamQuotaError) Error() string { return e.message }

func (e *upstreamQuotaError) merge(next *upstreamQuotaError) *upstreamQuotaError {
	//! Quota is account-wide: one endpoint reporting exhaustion outweighs another's throttle.
	//! A copy, so the merged verdict never rewrites the endpoint error it started from.
	if e == nil {
		merged := *next
		return &merged
	}
	if next.retryFor > e.retryFor || (e.throttled && !next.throttled) {
		e.message = next.message
	}
	e.retryFor = max(e.retryFor, next.retryFor)
	e.throttled = e.throttled && next.throttled
	return e
}

// monthlyLimitReason is Kiro's reason for spent monthly credits. The IDE's requests get it with a
// 402; Kiro CLI's shape, which API key accounts use, gets a 400 (ServiceQuotaExceededException).
const monthlyLimitReason = "MONTHLY_REQUEST_COUNT"

func isUsageQuotaExhaustedMessage(msg string) bool {
	//! Kiro reports spent monthly usage as reason MONTHLY_REQUEST_COUNT; ThrottlingException,
	//! INSUFFICIENT_MODEL_CAPACITY and unknown 429s are transient and must not cost days.
	msg = strings.ToLower(msg)
	for _, marker := range []string{
		"monthly",
		"usage limit",
		"quota exhausted",
		"quota exceeded",
		"quota reached",
		"insufficient_quota",
		"exceeded your current quota",
	} {
		if strings.Contains(msg, marker) {
			return true
		}
	}
	return false
}

func retryAfterDuration(value string, now time.Time) time.Duration {
	value = strings.TrimSpace(value)
	const limit = time.Hour
	if seconds, err := strconv.ParseInt(value, 10, 64); err == nil {
		if seconds <= 0 {
			return 0
		}
		if seconds >= int64(limit/time.Second) {
			return limit
		}
		return time.Duration(seconds) * time.Second
	}
	if date, err := http.ParseTime(value); err == nil {
		delay := date.Sub(now)
		if delay <= 0 {
			return 0
		}
		if delay > limit {
			return limit
		}
		return delay
	}
	return 0
}

func upstreamFailureStatus(err error) int {
	return upstreamFailureStatusOr(err, http.StatusInternalServerError)
}

// upstreamFailureStatusOr is upstreamFailureStatus with fallback for an error
// that is none of the typed upstream failures.
func upstreamFailureStatusOr(err error, fallback int) int {
	var client *upstreamClientError
	if errors.As(err, &client) {
		return client.status
	}
	var quota *upstreamQuotaError
	if errors.As(err, &quota) {
		return http.StatusTooManyRequests
	}
	//! The outbound route is down, not the server: a client may retry once a proxy recovers.
	//! An account's own or the global proxy, or Kiro unreachable, answers as a pool proxy does.
	if proxypool.IsProxyError(err) || isUpstreamTransportError(err) {
		return http.StatusServiceUnavailable
	}
	return fallback
}

// noteThrottleRetryAfter gives the 429 for a Kiro throttle the wait the pool set for it. Kiro's
// throttle names no wait (no Retry-After, x-amzn-kiro-ratelimit-retry-after or
// retryAfterMilliseconds, live), so the 429 had no Retry-After and clients retried at once, into
// a 503 for the same cooldown. A wait Kiro did name still goes out through setUpstreamRetryAfter.
func (h *Handler) noteThrottleRetryAfter(ctx context.Context, model string, err error) {
	var quota *upstreamQuotaError
	if !errors.As(err, &quota) || !quota.throttled || quota.retryFor > 0 {
		return
	}
	noteRetryAfter(ctx, h.pool.CooldownRetryAfter(model, allowedAccountsFromContext(ctx)))
}

func setUpstreamRetryAfter(w http.ResponseWriter, err error) {
	var quota *upstreamQuotaError
	if errors.As(err, &quota) && quota.retryFor > 0 {
		//! Duration division yields a Duration; int64 strips the unit so the header is bare seconds per RFC 9110.
		seconds := int64((quota.retryFor + time.Second - 1) / time.Second)
		w.Header().Set("Retry-After", strconv.FormatInt(seconds, 10))
	}
}

// isContextOverflowError reports whether Kiro refused the input as longer than the model's
// context window: generateAssistantResponse answers 400 CONTENT_LENGTH_EXCEEDS_THRESHOLD
// ("Input content length exceeds threshold." or "Input is too long."), and CreateResponse's
// 413 or context_length_exceeded reads the same way (responsesFailure.proxyError).
func isContextOverflowError(err error) bool {
	var client *upstreamClientError
	if !errors.As(err, &client) {
		return false
	}
	return strings.Contains(client.message, "CONTENT_LENGTH_EXCEEDS_THRESHOLD") || strings.Contains(client.message, "Input is too long")
}

// attachmentRejection matches Kiro's reasons for an image or document it does not take, such as
// IMAGE_FORMAT_UNSUPPORTED and DOCUMENT_MODEL_NOT_SUPPORTED.
var attachmentRejection = regexp.MustCompile(`"reason"\s*:\s*"((?:IMAGE|DOCUMENT)_[A-Z_]+)"`)

// attachmentRejectionReason is the reason of Kiro's 400 for an image or document, "" for any
// other error.
func attachmentRejectionReason(err error) string {
	var client *upstreamClientError
	if !errors.As(err, &client) || client.status != http.StatusBadRequest {
		return ""
	}
	if m := attachmentRejection.FindStringSubmatch(client.message); m != nil {
		return m[1]
	}
	return ""
}

// isRequestContentRejection reports Kiro's verdict on what the request holds: every endpoint
// and every account gives the same one, so nothing is tried again with the same content.
func isRequestContentRejection(err error) bool {
	return isContextOverflowError(err) || isReasoningRejection(err) || attachmentRejectionReason(err) != ""
}

// attachmentRejectionAdvice says in plain words what the client can change.
var attachmentRejectionAdvice = map[string]string{
	"IMAGE_FORMAT_UNSUPPORTED":     "Kiro refused an image in this request: this model takes no images, or the image is not PNG, JPEG, GIF or WebP.",
	"DOCUMENT_MODEL_NOT_SUPPORTED": "This model cannot read documents. Use a model that takes images, or send the document as text.",
}

// claudeContextOverflowPrefix starts the Anthropic error for an input over the context window,
// as the API words it ("prompt is too long: 215000 tokens > 200000 maximum"): Claude Code looks
// for it to compact the conversation and try again.
const claudeContextOverflowPrefix = "prompt is too long: "

// openAIContextOverflowCode is OpenAI's error code for an input over the context window, which
// Codex and the SDKs check to compact or trim the conversation.
const openAIContextOverflowCode = "context_length_exceeded"

func (h *Handler) sendClaudeUpstreamError(w http.ResponseWriter, err error) {
	setUpstreamRetryAfter(w, err)
	h.sendClaudeError(w, upstreamFailureStatus(err), claudeUpstreamErrorType(err), claudeUpstreamErrorMessage(err))
}

// sendClaudeStreamError ends a committed Claude stream: its 200 is already sent, so the
// failure travels as an error event, as the Anthropic API sends one mid-stream.
func (h *Handler) sendClaudeStreamError(w http.ResponseWriter, flusher http.Flusher, err error) {
	h.sendSSE(w, flusher, "error", map[string]interface{}{
		"type":  "error",
		"error": map[string]string{"type": claudeUpstreamErrorType(err), "message": claudeUpstreamErrorMessage(err)},
	})
}

func claudeUpstreamErrorMessage(err error) string {
	message := upstreamErrorText(err)
	if isContextOverflowError(err) {
		message = claudeContextOverflowPrefix + message
	}
	return message
}

// claudeUpstreamErrorType is the Anthropic error type for an upstream failure.
func claudeUpstreamErrorType(err error) string {
	if upstreamFailureStatus(err) == http.StatusTooManyRequests {
		return "rate_limit_error"
	}
	if isUpstreamClientError(err) {
		return "invalid_request_error"
	}
	return "api_error"
}

func (h *Handler) sendOpenAIUpstreamError(w http.ResponseWriter, err error) {
	setUpstreamRetryAfter(w, err)
	kind := "server_error"
	if isUpstreamClientError(err) {
		kind = "invalid_request_error"
	}
	if upstreamFailureStatus(err) == 429 {
		kind = "rate_limit_error"
	}
	if isContextOverflowError(err) {
		h.writeOpenAIError(w, upstreamFailureStatus(err), kind, upstreamErrorText(err), openAIContextOverflowCode, nil)
		return
	}
	h.sendOpenAIError(w, upstreamFailureStatus(err), kind, upstreamErrorText(err))
}
