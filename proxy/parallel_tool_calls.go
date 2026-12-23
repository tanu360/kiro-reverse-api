package proxy

import (
	"encoding/json"
	"sync/atomic"

	"kiro-proxy/logger"
)

//! Kiro has no switch for parallel tool calls. An Anthropic client that sets
//! tool_choice.disable_parallel_tool_use gets a directive in the user turn, and only the
//! first call of the reply reaches it; before, "weather in Rome and Paris?" came back with
//! two calls (live, 2026-11-20). Claude Code never sets it, so its turns are unchanged.
//!
//! OpenAI's parallel_tool_calls false stays unenforced: Codex 0.146 sent it by default
//! (see TestIssue151CodexPayloadRoundTripsThroughKiro) and handles several calls a turn,
//! so one call per turn would only slow it down. Codex 0.171 sends true. A Chat client that
//! declares legacy functions gets one call a turn: its reply's function_call holds only one.

// singleToolCallDirective asks the model for one tool call on this turn.
const singleToolCallDirective = "The client accepts at most one tool call on this turn. Do not call tools in parallel."

// claudeDisablesParallelToolUse reports whether an Anthropic tool_choice sets
// disable_parallel_tool_use.
func claudeDisablesParallelToolUse(value interface{}) bool {
	if value == nil {
		return false
	}
	raw, err := json.Marshal(value)
	if err != nil {
		return false
	}
	var choice struct {
		DisableParallelToolUse bool `json:"disable_parallel_tool_use"`
	}
	if json.Unmarshal(raw, &choice) != nil {
		return false
	}
	return choice.DisableParallelToolUse
}

// withSingleToolCall passes the reply's first tool call and drops the rest.
func withSingleToolCall(callback *KiroStreamCallback) *KiroStreamCallback {
	if callback == nil || callback.OnToolUse == nil {
		return callback
	}
	next := callback.OnToolUse
	var called atomic.Bool
	// open is the ID of the first call while its arguments stream.
	open := ""
	wrapped := *callback
	if onToolInput := callback.OnToolInput; onToolInput != nil {
		wrapped.OnToolInput = func(input KiroToolInput) {
			if !called.Swap(true) {
				open = input.ToolUseID
			}
			if input.ToolUseID == open {
				onToolInput(input)
			}
		}
	}
	if onToolCut := callback.OnToolCut; onToolCut != nil {
		//! Once the client has its one call, a cut second one was never going to reach it.
		wrapped.OnToolCut = func(call KiroToolInput) {
			if !called.Load() || (open != "" && call.ToolUseID == open) {
				onToolCut(call)
			}
		}
	}
	wrapped.OnToolUse = func(tu KiroToolUse) {
		if open != "" && tu.ToolUseID == open {
			open = ""
			next(tu)
			return
		}
		if called.Swap(true) {
			logger.Infof("[ToolChoice] Dropped tool call %s (%s): the client turned parallel tool use off", tu.ToolUseID, tu.Name)
			return
		}
		next(tu)
	}
	return &wrapped
}
