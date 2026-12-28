package proxy

import (
	"errors"
	"fmt"
	"strings"

	"kiro-proxy/proxypool"
)

var (
	errEmptyKiroStream           = errors.New("upstream stream ended before any output")
	errUpstreamTruncatedResponse = errors.New("upstream truncated response without stop reason")
	errIncompleteKiroToolInput   = errors.New("upstream stream ended with incomplete tool input")
	errInvalidKiroEventStream    = errors.New("invalid upstream event stream")
	errKiroEventStreamUpstream   = errors.New("upstream event stream error")
	errKiroStreamIdle            = errors.New("upstream stream idle timeout")
	// errKiroOutputLimit ends an answer that reached Kiro's output limit; what came before it is good.
	errKiroOutputLimit = fmt.Errorf("%w: output limit", errKiroEventStreamUpstream)
)

type streamTurnSignals struct {
	//! What one upstream stream proved about its own completeness.
	// sawContent counts only answer text outside inline <thinking> blocks; handlers render those blocks as reasoning.
	sawContent   bool
	sawReasoning bool
	// Thinking-mode reasoning that arrived inline in assistantResponseEvent rather than as reasoningContentEvent.
	sawInlineThinking bool
	toolCount         int
	stopReason        string
	// Only metering confirms a completed turn; context occupancy can arrive before completion.
	sawTrailer bool
}

// hasOutput reports whether the model wrote anything the client got.
func (t streamTurnSignals) hasOutput() bool {
	return t.sawContent || t.sawReasoning || t.sawInlineThinking || t.toolCount > 0
}

func classifyStreamIntegrity(turn streamTurnSignals, lenient bool) error {
	//! A clean EOF proves nothing: a stream that died mid-answer looks like a finished one.
	//! stopReason only rides in metadataEvent, which IdC / Enterprise accounts never send
	//! (upstream Kiro-Go #147, #158), so answer text plus metering also counts as complete.
	//! Reasoning without an answer stays truncated: metering bills thinking even when the turn died.
	//! That holds for inline <thinking> blocks too, which is why they never count as answer text.
	switch {
	case turn.toolCount > 0:
		return nil
	//! A tool_use stop with no tool delivered lost the tool frames (upstream Kiro-Go #159).
	//! Accepting it maps the turn to end_turn / stop, and the agent loop stalls without an error.
	case isToolUseStopReason(turn.stopReason):
		return errUpstreamTruncatedResponse
	//! A refusal, filter or cap may legitimately end a turn before any output; retrying it
	//! as an empty stream would replace the right stop reason with an error.
	case !turn.hasOutput() && !isExplicitNonEndTurnStop(turn.stopReason):
		return errEmptyKiroStream
	case strings.TrimSpace(turn.stopReason) != "":
		return nil
	case turn.sawContent && turn.sawTrailer:
		return nil
	//! Opt-in escape hatch for deployments that never receive metering at all
	//! (Kiro-Go #161 residual). Answer text with no reasoning and no trailer is
	//! accepted as complete. Off by default, because a stream cut mid-answer
	//! leaves exactly this shape, and then a truncated reply is served as final.
	//! Inline thinking is deliberately not excluded here: every thinking-mode turn on
	//! these accounts carries it, so excluding it would reject all of them.
	case lenient && turn.sawContent && !turn.sawReasoning:
		return nil
	default:
		return errUpstreamTruncatedResponse
	}
}

func isToolUseStopReason(reason string) bool {
	switch strings.NewReplacer("_", "", "-", "", " ", "").Replace(normalizeStopReason(reason)) {
	case "tooluse", "toolcalls", "toolcall":
		return true
	}
	return false
}

// afterOutputError is a failure that came once part of the reply went to the callback.
type afterOutputError struct{ error }

func (e *afterOutputError) Unwrap() error { return e.error }

func isExplicitNonEndTurnStop(reason string) bool {
	return mapClaudeStopReason(reason, 0) != "end_turn"
}

func inferMaxTokensStop(reason string, outputTokens, maxTokens int) string {
	//! IdC / Enterprise accounts never send a stopReason, so a reply cut at the output cap
	//! would read as finished. Output reaching the requested cap is the only evidence left.
	//! outputTokens may be a local estimate; only a reply at or past the cap counts.
	if strings.TrimSpace(reason) == "" && maxTokens > 0 && outputTokens >= maxTokens {
		return "max_tokens"
	}
	return reason
}

func requestedMaxTokens(payload *KiroPayload) int {
	if payload == nil || payload.InferenceConfig == nil {
		return 0
	}
	return payload.InferenceConfig.MaxTokens
}

func eventStopReason(event map[string]interface{}) string {
	if reason := firstStringField(event, "stopReason", "stop_reason", "finishReason", "finish_reason"); reason != "" {
		return reason
	}
	// Restrict traversal to protocol envelopes, never tool arguments or arbitrary content.
	for _, key := range []string{"metadata", "metadataEvent", "assistantResponseEvent"} {
		if nested, ok := event[key].(map[string]interface{}); ok {
			if reason := firstStringField(nested, "stopReason", "stop_reason", "finishReason", "finish_reason"); reason != "" {
				return reason
			}
		}
	}
	return ""
}

func isStreamIntegrityError(err error) bool {
	//! Integrity failures are upstream hiccups, not account faults: retry them, but never cool the account down.
	//! So is a connection that died: many accounts share one, and none of them is at fault.
	return proxypool.IsLostHTTP2Connection(err) ||
		errors.Is(err, errEmptyKiroStream) ||
		errors.Is(err, errUpstreamTruncatedResponse) ||
		errors.Is(err, errIncompleteKiroToolInput) ||
		errors.Is(err, errInvalidKiroEventStream) ||
		errors.Is(err, errKiroStreamIdle)
}

func normalizeStopReason(reason string) string {
	return strings.ToLower(strings.TrimSpace(reason))
}

func mapClaudeStopReason(reason string, toolCount int) string {
	switch normalizeStopReason(reason) {
	//! A refusal beats the turn's tool calls: clients must not run what a refused turn asked for.
	case "refusal", "content_filter", "content_filtered", "guardrail_intervened":
		return "refusal"
	}
	if toolCount > 0 {
		return "tool_use"
	}
	switch normalizeStopReason(reason) {
	case "max_tokens", "max_output_tokens", "length", stopRepetition:
		return "max_tokens"
	case "model_context_window_exceeded", "context_window_exceeded":
		return "model_context_window_exceeded"
	case "stop_sequence":
		return "stop_sequence"
	case "pause_turn":
		return "pause_turn"
	default:
		return "end_turn"
	}
}

func mapOpenAIFinishReason(reason string, toolCount int) string {
	if isRefusalStop(reason) {
		return "content_filter"
	}
	if toolCount > 0 {
		return "tool_calls"
	}
	switch normalizeStopReason(reason) {
	case "max_tokens", "max_output_tokens", "length", "model_context_window_exceeded", "context_window_exceeded", stopRepetition:
		return "length"
	default:
		return "stop"
	}
}

func mapResponsesCompletion(reason string) (status, incompleteReason string) {
	//! mapResponsesCompletion returns the Responses API status and incomplete_details.reason.
	if isRefusalStop(reason) {
		return "incomplete", "content_filter"
	}
	switch normalizeStopReason(reason) {
	case "max_tokens", "max_output_tokens", "length", "model_context_window_exceeded", "context_window_exceeded", stopRepetition:
		return "incomplete", "max_output_tokens"
	default:
		return "completed", ""
	}
}
