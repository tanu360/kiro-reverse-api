package proxy

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"kiro-proxy/config"
	"kiro-proxy/logger"
	"kiro-proxy/proxypool"
)

// suspensionProbeModel is a model ID Kiro never lists. Kiro checks a suspension before it
// validates the model, so a chat request for it answers 403 TEMPORARILY_SUSPENDED for a
// suspended account and 400 INVALID_MODEL_ID for one that can serve. Both answers come
// before any inference, so the probe costs no credits.
const suspensionProbeModel = "kiro-proxy-suspension-probe"

const suspensionProbeTimeout = 30 * time.Second

// idleSuspensionCheckEvery is how often the models sweep probes an account that served no
// request in that time. Traffic itself finds a suspension on an account in use.
// ! A probe is a request Kiro rejects, which no Kiro client sends; it runs rarely and only
// ! where nothing else would tell, so an account in use is never probed on a timer.
const idleSuspensionCheckEvery = 24 * time.Hour

// errAccountSuspended marks Kiro's suspension answer to a probe.
var errAccountSuspended = errors.New("account suspended")

// probeSuspension asks Kiro whether it has suspended the account. It returns an error
// wrapping errAccountSuspended for a suspended account, nil when Kiro refused only the model
// (the account can serve), and any other failure as it came: that one proves nothing about
// a suspension.
func probeSuspension(ctx context.Context, account *config.Account) error {
	//! Usage and the model list keep answering for a suspended account; only a chat request
	//! shows the suspension, so those checks alone report a suspended account as active.
	ctx, cancel := context.WithTimeout(withSingleEndpoint(ctx), suspensionProbeTimeout)
	defer cancel()
	payload := OpenAIToKiro(&OpenAIRequest{
		Model:    suspensionProbeModel,
		Messages: []OpenAIMessage{{Role: "user", Content: "ok"}},
	}, false)
	//! Set after the translation: a model mapping (a substring rule such as "pro") would turn the
	//! probe into a real model, and a real model answers with inference the account pays for.
	payload.ConversationState.CurrentMessage.UserInputMessage.ModelID = suspensionProbeModel
	err := CallKiroAPIContext(ctx, account, payload, &KiroStreamCallback{
		OnText:         func(string, bool) {},
		OnToolUse:      func(KiroToolUse) {},
		OnComplete:     func(int, int) {},
		OnError:        func(error) {},
		OnCredits:      func(float64) {},
		OnContextUsage: func(float64) {},
		OnStopReason:   func(string) {},
	})
	switch {
	case err == nil || isModelRefusal(err):
		return nil
	case isUpstreamTransportError(err) || proxypool.IsProxyError(err):
		//! No Kiro answer: a proxy's own "account suspended" is about the proxy, not this account.
		return err
	case strings.HasPrefix(err.Error(), "HTTP 403 from ") && isSuspensionErrorMessage(err.Error()):
		return fmt.Errorf("%w: %v", errAccountSuspended, err)
	default:
		return err
	}
}

// suspensionProbe is probeSuspension. Tests replace it: no test reaches Kiro.
var suspensionProbe = probeSuspension

// suspensionProbeLog holds when each account was last probed, for the idle check.
type suspensionProbeLog struct {
	mu sync.Mutex
	at map[string]time.Time
}

func (l *suspensionProbeLog) note(id string, at time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.at == nil {
		l.at = make(map[string]time.Time)
	}
	l.at[id] = at
}

func (l *suspensionProbeLog) last(id string) time.Time {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.at[id]
}

// checkSuspension probes the account and, when Kiro has suspended it, bans it the way a
// failed request would. It returns the suspension error, or nil. Any other probe failure is
// only logged: housekeeping acts on proof, and only the suspension answer is proof.
func (h *Handler) checkSuspension(ctx context.Context, account *config.Account) error {
	h.suspensionProbes.note(account.ID, time.Now())
	err := suspensionProbe(ctx, account)
	if errors.Is(err, errAccountSuspended) {
		h.disableAccount(account, "BANNED", banReasonSuspended)
		return err
	}
	if err != nil {
		logger.Debugf("[Suspension] Probe for %s proved nothing: %v", account.Email, err)
	}
	return nil
}

// idleSuspensionCheckDue reports whether the models sweep should probe the account: it served
// no request and was not probed within idleSuspensionCheckEvery. A new account and, after a
// restart, every idle one are probed on the first sweep.
func (h *Handler) idleSuspensionCheckDue(lastUsed int64, id string, now time.Time) bool {
	since := now.Add(-idleSuspensionCheckEvery)
	return time.Unix(lastUsed, 0).Before(since) && h.suspensionProbes.last(id).Before(since)
}
