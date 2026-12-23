package proxy

import (
	"fmt"
	"strings"
)

//! Chat Completions' function calling from before tools, which old clients and SDKs still send:
//! the request declares functions and picks one with function_call, an assistant turn carries
//! one function_call with no ID, and its result comes back as a "function" message that names
//! the function. Before, a function message was accepted and then dropped by the translator,
//! and the functions and calls were never read. applyLegacyFunctionCalling rewrites all of it
//! into the tools form before the checks, as LiteLLM maps it for providers without it, so the
//! checks, the translator and the token estimate read one shape. LiteLLM gives each call and
//! result a random ID, which never pair; here a call's ID comes from its message's position,
//! and a function message with the same name in the run of function messages right after the
//! call answers it. Names are compared trimmed, as convertOpenAITools trims tool names, and an
//! empty name never pairs.

// OpenAIFunctionCall is an assistant message's legacy function_call.
type OpenAIFunctionCall struct {
	Name      string `json:"name"`
	Arguments string `json:"arguments"`
}

// applyLegacyFunctionCalling turns functions into tools, function_call into tool_choice, an
// assistant function_call into a tool call and a function message into its tool result. A
// function message no call waits for keeps no ID and is narrated with its name. It returns a
// validation message for a request that mixes the two forms or sends a function_call OpenAI
// never took. An assistant function_call with no name is kept, as a tool call with no name is.
func applyLegacyFunctionCalling(req *OpenAIRequest) string {
	if len(req.Functions) > 0 {
		//! With both, the reply could hold function_call or tool_calls; the client could not
		//! tell which form its calls come back in.
		if len(req.Tools) > 0 {
			return "functions and tools cannot both be set; declare the functions as tools"
		}
		for _, function := range req.Functions {
			function.Type = "function"
			req.Tools = append(req.Tools, function)
		}
		req.Functions = nil
		req.legacyFunctions = true
	}
	if req.FunctionCall != nil {
		if req.ToolChoice != nil {
			return "function_call and tool_choice cannot both be set; use tool_choice"
		}
		choice, msg := legacyToolChoice(req.FunctionCall, req.Tools)
		if msg != "" {
			return msg
		}
		req.ToolChoice = choice
		req.FunctionCall = nil
	}

	// waitingID and waitingName are the call the function messages right after it may answer.
	var waitingID, waitingName string
	for i := range req.Messages {
		msg := &req.Messages[i]
		role := strings.TrimSpace(msg.Role)
		if msg.FunctionCall != nil && role != "assistant" {
			return fmt.Sprintf("messages[%d].function_call is only allowed on an assistant message", i)
		}
		if role != "function" {
			waitingID, waitingName = "", ""
		}
		switch role {
		case "assistant":
			call := msg.FunctionCall
			if call == nil {
				continue
			}
			//! The call's ID would sit among the client's own and could repeat one of them.
			if len(msg.ToolCalls) > 0 {
				return fmt.Sprintf("messages[%d].function_call and tool_calls cannot both be set", i)
			}
			tc := ToolCall{ID: fmt.Sprintf("call_function_%d", i), Type: "function"}
			tc.Function.Name, tc.Function.Arguments = strings.TrimSpace(call.Name), call.Arguments
			msg.ToolCalls = []ToolCall{tc}
			msg.FunctionCall = nil
			if tc.Function.Name != "" {
				waitingID, waitingName = tc.ID, tc.Function.Name
			}
		case "function":
			msg.Role = "tool"
			msg.Name = strings.TrimSpace(msg.Name)
			if msg.ToolCallID == "" && waitingID != "" && msg.Name == waitingName {
				msg.ToolCallID, waitingID = waitingID, ""
			}
		}
	}
	return ""
}

// legacyToolChoice maps function_call ("none", "auto" or {"name": ...}) onto tool_choice.
func legacyToolChoice(value interface{}, tools []OpenAITool) (interface{}, string) {
	switch v := value.(type) {
	case string:
		switch choice := strings.ToLower(strings.TrimSpace(v)); choice {
		case "none", "auto":
			return choice, ""
		}
	case map[string]interface{}:
		name, _ := v["name"].(string)
		if name = strings.TrimSpace(name); name == "" {
			break
		}
		for _, tool := range tools {
			if tool.Function.Name == name {
				return map[string]interface{}{"type": "function", "function": map[string]interface{}{"name": name}}, ""
			}
		}
		return nil, "function_call names an undeclared function"
	}
	return nil, `function_call must be "none", "auto" or {"name": "<function>"}`
}

// chatToolCallDelta is the stream delta that hands the client a tool call: an entry of
// tool_calls, or the function_call a client that declared functions reads.
func chatToolCallDelta(payload *KiroPayload, index int, call KiroToolInput) map[string]interface{} {
	function := map[string]string{"name": call.Name, "arguments": call.Fragment}
	if payload.LegacyFunctionCall {
		return map[string]interface{}{"function_call": function}
	}
	return map[string]interface{}{"tool_calls": []map[string]interface{}{{
		"index":    index,
		"id":       call.ToolUseID,
		"type":     "function",
		"function": function,
	}}}
}

// chatToolArgumentsDelta is the streamed delta that adds to the arguments of a call already begun.
func chatToolArgumentsDelta(payload *KiroPayload, index int, arguments string) map[string]interface{} {
	function := map[string]string{"arguments": arguments}
	if payload.LegacyFunctionCall {
		return map[string]interface{}{"function_call": function}
	}
	return map[string]interface{}{"tool_calls": []map[string]interface{}{{"index": index, "function": function}}}
}

// chatFinishReason is the reply's finish_reason: "function_call" where a client that declared
// functions waits for one.
func chatFinishReason(payload *KiroPayload, reason string) string {
	if payload.LegacyFunctionCall && reason == "tool_calls" {
		return "function_call"
	}
	return reason
}

// withLegacyFunctionCall moves a non-stream reply's tool call into function_call for a client
// that declared functions. SingleToolCall leaves the reply at most one.
func withLegacyFunctionCall(payload *KiroPayload, message map[string]interface{}) {
	calls, _ := message["tool_calls"].([]map[string]interface{})
	if !payload.LegacyFunctionCall || len(calls) == 0 {
		return
	}
	message["function_call"] = calls[0]["function"]
	delete(message, "tool_calls")
}
