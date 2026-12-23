package proxy

import (
	"context"
	"fmt"
	"net/http"
	"strings"

	"kiro-proxy/config"
	"kiro-proxy/logger"
)

//! Some models refuse harmless turns (Kiro's CONTENT_FILTERED), and another one often answers
//! them. With a fallback model set, a refused turn is asked once more, of that model.
//!
//!   - Only while the client has nothing of the reply. A stream that already showed text or
//!     reasoning keeps its refusal: its first event named the model, and one reply must not mix two.
//!   - Only once: the second answer stands, refusal or not.
//!   - Never around a key's limits: a key that may not use the fallback model, or whose accounts
//!     cannot serve it now, gets the refusal.
//!   - The reply names the model that answered, and the request log that one and the one that
//!     refused. The refused try stays in the request's attempts, and its credits are added to
//!     the request's.
//!   - Never when Kiro names the subject as the reason (bio, cbrn, ...): no other model should be
//!     tried with it either. "cyber" is the exception, for it often hits harmless code work.
//!   - Never when Kiro refuses the account rather than the prompt (restrictedModelError): that is
//!     an error, and another account answers with the model the client asked for.

// refusedModelHeader names the model that refused, on a reply the fallback model gave.
const refusedModelHeader = "X-Refused-Model"

// refusableTurn is what the fallback needs of a client's turn: the model asked, the size of the
// prompt, and how to answer it with another model.
type refusableTurn struct {
	model       string
	inputTokens int
	answer      func(w http.ResponseWriter, model string)
}

type refusableTurnKey struct{}

// withRefusalFallback lets a refusal of the turn be answered by answer with the fallback model.
// The context answer runs under must not come from here, so a second refusal is final.
func withRefusalFallback(ctx context.Context, model string, inputTokens int, answer func(w http.ResponseWriter, model string)) context.Context {
	return context.WithValue(ctx, refusableTurnKey{}, &refusableTurn{model: model, inputTokens: inputTokens, answer: answer})
}

// mayFallBack reports whether a refusal of the request could be answered by the fallback model.
func mayFallBack(ctx context.Context) bool {
	return ctx.Value(refusableTurnKey{}) != nil && config.GetRefusalFallbackModel() != ""
}

// refusalFallback answers the turn again on w with the fallback model and reports whether it did;
// the caller then returns. Callers ask only while the client has nothing of the reply.
func (h *Handler) refusalFallback(ctx context.Context, w http.ResponseWriter, account *config.Account, stopReason string, refusal kiroRefusal, credits float64) bool {
	turn, _ := ctx.Value(refusableTurnKey{}).(*refusableTurn)
	if turn == nil {
		return false
	}
	model := h.refusalFallbackModel(ctx, account, turn.model, turn.inputTokens, stopReason, refusal, credits)
	if model == "" {
		return false
	}
	//! The body can only name the model that answered. A Claude stream has sent its headers by now.
	if !sseStreamOpen(w) {
		w.Header().Set(refusedModelHeader, turn.model)
	}
	turn.answer(w, model)
	return true
}

// refusalFallbackModel is the model to ask after asked ended its answer with stopReason, or ""
// when the reply stands. Naming one closes the refused try in the request's records.
func (h *Handler) refusalFallbackModel(ctx context.Context, account *config.Account, asked string, inputTokens int, stopReason string, refusal kiroRefusal, credits float64) string {
	if !isRefusalStop(stopReason) {
		return ""
	}
	model, _ := ParseModelAndThinking(config.GetRefusalFallbackModel(), config.GetThinkingConfig().Suffix)
	if model == "" || strings.EqualFold(model, asked) {
		return ""
	}
	reason := ""
	switch {
	case refusal.Category != "" && refusal.Category != "cyber":
		reason = "it was refused as " + refusal.Category
	case apiKeyModelRefusal(ctx, model) != "":
		reason = "the API key may not use it"
	case !h.pool.CanServeModel(model, allowedAccountsFromContext(ctx)):
		reason = "no account can serve it now"
	case inputTokens >= getContextWindowSize(model):
		//! The client would get "prompt is too long" for a prompt its own model has room for.
		reason = "the prompt does not fit it"
	}
	if reason != "" {
		logger.Warnf("[RefusalFallback] %s refused the request, not asking %s: %s", asked, model, reason)
		return ""
	}
	logger.Infof("[RefusalFallback] %s refused the request, asking %s", asked, model)
	traceAttemptFailed(ctx, account, http.StatusOK, fmt.Errorf("%s (%s, asked again of %s)", refusal.logMessage(), asked, model))
	//! The account answered and was billed; only the model declined.
	h.pool.RecordSuccess(account.ID)
	if trace := requestTraceFromContext(ctx); trace != nil {
		trace.refusedModel = asked
		trace.addLateCredits(account.ID, credits)
	}
	return model
}
