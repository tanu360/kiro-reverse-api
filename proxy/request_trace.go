package proxy

import (
	"context"
	"net/http"
	"strings"
	"sync"
	"time"
)

const (
	requestEndpointClaude    = "claude"
	requestEndpointOpenAI    = "openai"
	requestEndpointResponses = "responses"
)

type requestTrace struct {
	startedAt time.Time
	endpoint  string
	attempts  attemptChain
	requestID string
	// client is the coding tool that sent the request (classifyRequestClient), "" when unknown.
	client string

	// stopReason is why the reply ended (loggedStopReason). effort is the reasoning effort the
	// client asked for, and effortSent the level in the payload that went to Kiro.
	stopReason string
	effort     string
	effortSent string
	// refusedModel is the model that refused the turn before the fallback model was asked.
	refusedModel string

	// conversationID is the session affinity key of the request's payload.
	conversationID string
	// body is the client's request body, kept for replay when it is small enough;
	// bodySize is its length either way. headers are the replayHeaders it sent.
	body     []byte
	bodySize int
	headers  map[string]string
	// replayOf is the logged request an admin replayed to make this one.
	replayOf int64
	// loggedID is the id of this request's log row once it is written.
	loggedID int64

	// Credits billed after the response ended (a cut reply's billing event): held in
	// latePending until the request is logged, then counted by lateApply (cut_billing.go).
	lateMu      sync.Mutex
	latePending []lateCredit
	lateApply   func(accountID string, credits float64)
}

type requestTraceKey struct{}

func withRequestTrace(r *http.Request, endpoint string) *http.Request {
	//! The clock starts before auth, so the logged duration is what the client waited.
	trace := &requestTrace{
		startedAt: time.Now(),
		endpoint:  endpoint,
		requestID: requestIDFromContext(r.Context()),
		client:    classifyRequestClient(r.Header),
	}
	return r.WithContext(context.WithValue(r.Context(), requestTraceKey{}, trace))
}

func requestTraceFromContext(ctx context.Context) *requestTrace {
	if ctx == nil {
		return nil
	}
	trace, _ := ctx.Value(requestTraceKey{}).(*requestTrace)
	return trace
}

func (t *requestTrace) durationMs() int64 {
	if t == nil || t.startedAt.IsZero() {
		return 0
	}
	return time.Since(t.startedAt).Milliseconds()
}

func (t *requestTrace) endpointName() string {
	if t == nil {
		return ""
	}
	return t.endpoint
}

func (t *requestTrace) clientName() string {
	if t == nil {
		return ""
	}
	return t.client
}

func (t *requestTrace) conversation() string {
	if t == nil {
		return ""
	}
	return t.conversationID
}

func (t *requestTrace) stopReasonValue() string {
	if t == nil {
		return ""
	}
	return t.stopReason
}

func (t *requestTrace) refusedModelValue() string {
	if t == nil {
		return ""
	}
	return t.refusedModel
}

func (t *requestTrace) efforts() (asked, sent string) {
	if t == nil {
		return "", ""
	}
	return t.effort, t.effortSent
}

// noteRequestEffort keeps what the client asked for and what payload really carries: a level
// the model does not list is moved to one it does, and a model without levels gets none.
func noteRequestEffort(ctx context.Context, asked string, payload *KiroPayload) {
	trace := requestTraceFromContext(ctx)
	if trace == nil {
		return
	}
	trace.effort = loggedWord(asked)
	trace.effortSent = ""
	if payload == nil {
		return
	}
	for _, field := range []string{"output_config", "reasoning"} {
		if setting, ok := payload.AdditionalModelRequestFields[field].(map[string]interface{}); ok {
			if level, ok := setting["effort"].(string); ok {
				trace.effortSent = loggedWord(level)
			}
		}
	}
}

func noteStopReason(ctx context.Context, reason string) {
	if trace := requestTraceFromContext(ctx); trace != nil {
		trace.stopReason = loggedStopReason(reason)
	}
}

// loggedStopReason names an upstream stop reason the way Anthropic does, so one filter finds
// every spelling of a refusal. A reason the proxy does not know is kept as it came, and none
// stays empty rather than reading as a finished answer.
func loggedStopReason(reason string) string {
	word := loggedWord(reason)
	switch known := mapClaudeStopReason(reason, 0); {
	case isToolUseStopReason(reason):
		return "tool_use"
	case word == stopRepetition:
		return word
	case known != "end_turn":
		return known
	case word == "stop" || word == "endturn":
		return known
	}
	return word
}

// loggedWord is a client's or Kiro's own word, short enough for a log column.
func loggedWord(raw string) string {
	word := strings.ToLower(strings.TrimSpace(raw))
	if len(word) > 40 {
		word = strings.ToValidUTF8(word[:40], "")
	}
	return word
}

func (t *requestTrace) replayOfID() int64 {
	if t == nil {
		return 0
	}
	return t.replayOf
}

// requestIDValue is the id the client got in {request_id}, so a log row can be found from it.
func (t *requestTrace) requestIDValue() string {
	if t == nil {
		return ""
	}
	return t.requestID
}

func requestEndpointForPath(path string) string {
	switch path {
	case "/v1/messages", "/messages", "/anthropic/v1/messages":
		return requestEndpointClaude
	case "/v1/chat/completions", "/chat/completions":
		return requestEndpointOpenAI
	case "/v1/responses", "/responses":
		return requestEndpointResponses
	}
	return ""
}

func classifyRequestError(success bool, status int, message string) string {
	//! Account faults come first: their messages are specific, while statuses are often a generic 500.
	if strings.HasPrefix(message, refusedRequestPrefix) {
		return errorTypeRefusal
	}
	if success {
		return ""
	}
	lower := strings.ToLower(message)
	switch {
	case status == 499:
		return "client_closed"
	case status == http.StatusTooManyRequests && strings.Contains(lower, "limit exceeded"),
		status == http.StatusTooManyRequests && strings.Contains(lower, "api key call limit"):
		return "api_key_limit"
	//! Before the quota: Kiro can send a suspension as a 429.
	case isSuspensionLogText(status, message):
		return "suspended"
	case isOverageErrorMessage(message):
		return "overage"
	case isQuotaErrorMessage(message):
		return "quota"
	case isProfileUnavailableErrorMessage(message):
		return "profile"
	//! Before auth: a proxy's own "authentication failed" or "Forbidden" says nothing about the token.
	case isProxyFailureMessage(message):
		return errorTypeProxy
	case isAuthErrorMessage(message), status == http.StatusUnauthorized:
		return "auth"
	case strings.Contains(lower, "upstream stream ended"),
		strings.Contains(lower, "upstream truncated response"),
		strings.Contains(lower, "upstream event stream"):
		return "stream"
	case strings.Contains(lower, "no available accounts"):
		return "no_accounts"
	case status == http.StatusBadRequest, status == http.StatusNotFound, status == http.StatusMethodNotAllowed:
		return "invalid_request"
	case status == http.StatusTooManyRequests:
		return "rate_limit"
	case strings.Contains(lower, "timeout"), strings.Contains(lower, "deadline exceeded"):
		return "timeout"
	case status >= 500 || status == 0:
		return "upstream"
	default:
		return "unknown"
	}
}
