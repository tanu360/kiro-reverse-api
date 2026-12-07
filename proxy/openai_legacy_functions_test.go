package proxy

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

const legacyWeatherFunctions = `"functions":[{"name":"get_weather","description":"Current weather","parameters":{"type":"object","properties":{"city":{"type":"string"}}}}]`

const legacyWeatherRound = `{"role":"user","content":"Weather in Delhi?"},
	{"role":"assistant","content":null,"function_call":{"name":"get_weather","arguments":"{\"city\":\"Delhi\"}"}},
	{"role":"function","name":"get_weather","content":"WEATHER_RESULT_31C"}`

// chatRequestToKiro runs a Chat Completions body through the handler's steps up to the Kiro
// payload, and fails on a validation error.
func chatRequestToKiro(t *testing.T, body string) *KiroPayload {
	t.Helper()
	var req OpenAIRequest
	if err := json.Unmarshal([]byte(body), &req); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if msg := applyLegacyFunctionCalling(&req); msg != "" {
		t.Fatalf("legacy functions: %s", msg)
	}
	applyChatWebSearchOptions(&req)
	if msg := validateOpenAIRequestShape(&req); msg != "" {
		t.Fatalf("validate: %s", msg)
	}
	return OpenAIToKiro(&req, false)
}

// capturingKiroHandler answers every Kiro call with frames and keeps the request bodies.
func capturingKiroHandler(t *testing.T, frames func() [][]byte) (*Handler, func() []string) {
	t.Helper()
	var mu sync.Mutex
	var bodies []string
	h := newStreamTestHandler(t, func(w http.ResponseWriter, r *http.Request) {
		var payload json.RawMessage
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			t.Errorf("decode Kiro body: %v", err)
		}
		mu.Lock()
		bodies = append(bodies, string(payload))
		mu.Unlock()
		writeFrames(w, frames()...)
	})
	return h, func() []string {
		mu.Lock()
		defer mu.Unlock()
		return append([]string(nil), bodies...)
	}
}

func lastKiroPayload(t *testing.T, bodies []string) KiroPayload {
	t.Helper()
	if len(bodies) == 0 {
		t.Fatal("Kiro was not called")
	}
	var payload KiroPayload
	if err := json.Unmarshal([]byte(bodies[len(bodies)-1]), &payload); err != nil {
		t.Fatalf("decode Kiro payload: %v", err)
	}
	return payload
}

// A function message answering the assistant's function_call reached Kiro as nothing: the
// translator had no case for the role, so the result vanished without an error.
func TestLegacyFunctionResultReachesKiroThroughHandler(t *testing.T) {
	h, kiroBodies := capturingKiroHandler(t, func() [][]byte {
		return [][]byte{answerFrame(t, "It is 31C."), meteringFrame(t)}
	})
	body := `{"model":"claude-sonnet-4.5",` + legacyWeatherFunctions + `,"messages":[` + legacyWeatherRound + `]}`
	postOK(t, h, "/v1/chat/completions", body)

	payload := lastKiroPayload(t, kiroBodies())
	current := payload.ConversationState.CurrentMessage.UserInputMessage
	ctx := current.UserInputMessageContext
	//! Kiro gets the sanitized name; ToolNameMap turns it back for the client.
	if ctx == nil || len(ctx.Tools) != 1 || ctx.Tools[0].ToolSpecification.Name != "getWeather" {
		t.Fatalf("functions were not declared as tools: %s", mustJSON(t, current))
	}
	if len(ctx.ToolResults) != 1 || ctx.ToolResults[0].Content[0].Text != "WEATHER_RESULT_31C" {
		t.Fatalf("function result is not a structured tool result: %s", mustJSON(t, current))
	}
	history := payload.ConversationState.History
	last := history[len(history)-1].AssistantResponseMessage
	if last == nil || len(last.ToolUses) != 1 || last.ToolUses[0].Name != "getWeather" || last.ToolUses[0].ToolUseID != ctx.ToolResults[0].ToolUseID {
		t.Fatalf("function_call is not the toolUse the result answers: %s", mustJSON(t, history))
	}
	if last.ToolUses[0].Input["city"] != "Delhi" {
		t.Fatalf("function_call arguments lost: %s", mustJSON(t, last))
	}
}

// Without functions declared, the round is narrated, and the result keeps the function's name.
func TestLegacyFunctionResultWithoutFunctionsIsNarrated(t *testing.T) {
	payload := chatRequestToKiro(t, `{"model":"claude-sonnet-4.5","messages":[`+legacyWeatherRound+`]}`)
	current := payload.ConversationState.CurrentMessage.UserInputMessage
	if !strings.Contains(current.Content, "[get_weather] WEATHER_RESULT_31C") {
		t.Fatalf("narrated result missing or unnamed: %q", current.Content)
	}
	if current.UserInputMessageContext != nil {
		t.Fatalf("structured tool context sent with no tool list: %s", mustJSON(t, current))
	}
}

// A function message no call waits for (none before it, or one for another function) is
// narrated with its name; the result that does answer the call stays structured.
func TestLegacyFunctionResultWithoutItsCallIsNarratedWithItsName(t *testing.T) {
	t.Run("no call before it", func(t *testing.T) {
		payload := chatRequestToKiro(t, `{"model":"claude-sonnet-4.5",`+legacyWeatherFunctions+`,"messages":[
			{"role":"user","content":"hi"},
			{"role":" function ","name":"get_weather","content":"ORPHAN_RESULT"}]}`)
		current := payload.ConversationState.CurrentMessage.UserInputMessage
		if !strings.Contains(current.Content, "[get_weather] ORPHAN_RESULT") {
			t.Fatalf("orphan result missing or unnamed: %q", current.Content)
		}
		if ctx := current.UserInputMessageContext; ctx == nil || len(ctx.ToolResults) != 0 {
			t.Fatalf("orphan result sent as a structured result: %s", mustJSON(t, current))
		}
	})
	t.Run("call for another function", func(t *testing.T) {
		payload := chatRequestToKiro(t, `{"model":"claude-sonnet-4.5",`+legacyWeatherFunctions+`,"messages":[
			{"role":"user","content":"Weather in Delhi?"},
			{"role":"assistant","content":null,"function_call":{"name":"get_weather","arguments":"{}"}},
			{"role":"function","name":"get_time","content":"STRAY_RESULT"},
			{"role":"function","name":"get_weather","content":"WEATHER_RESULT_31C"}]}`)
		current := payload.ConversationState.CurrentMessage.UserInputMessage
		if !strings.Contains(current.Content, "[get_time] STRAY_RESULT") {
			t.Fatalf("stray result missing or unnamed: %q", current.Content)
		}
		ctx := current.UserInputMessageContext
		if ctx == nil || len(ctx.ToolResults) != 1 || ctx.ToolResults[0].ToolUseID != "call_function_1" || ctx.ToolResults[0].Content[0].Text != "WEATHER_RESULT_31C" {
			t.Fatalf("the answering result is not paired with its call: %s", mustJSON(t, current))
		}
	})
}

// Each round's call gets its own ID from its position, so every result pairs with its call.
func TestLegacyFunctionMultipleRounds(t *testing.T) {
	payload := chatRequestToKiro(t, `{"model":"claude-sonnet-4.5",`+legacyWeatherFunctions+`,"messages":[
		`+legacyWeatherRound+`,
		{"role":"assistant","content":"It is 31C in Delhi."},
		{"role":"user","content":"And Mumbai?"},
		{"role":"assistant","content":null,"function_call":{"name":"get_weather","arguments":"{\"city\":\"Mumbai\"}"}},
		{"role":"function","name":"get_weather","content":"MUMBAI_RESULT_29C"}]}`)
	raw := string(mustJSON(t, payload.ConversationState))
	if !strings.Contains(raw, "WEATHER_RESULT_31C") || !strings.Contains(raw, "MUMBAI_RESULT_29C") {
		t.Fatalf("a round's result is missing: %s", raw)
	}
	ctx := payload.ConversationState.CurrentMessage.UserInputMessage.UserInputMessageContext
	if ctx == nil || len(ctx.ToolResults) != 1 || ctx.ToolResults[0].ToolUseID != "call_function_5" || ctx.ToolResults[0].Content[0].Text != "MUMBAI_RESULT_29C" {
		t.Fatalf("the second round's result is not paired with its call: %s", raw)
	}
	history := payload.ConversationState.History
	if last := history[len(history)-1].AssistantResponseMessage; last == nil || len(last.ToolUses) != 1 || last.ToolUses[0].ToolUseID != "call_function_5" || last.ToolUses[0].Input["city"] != "Mumbai" {
		t.Fatalf("the second call is not the last turn: %s", mustJSON(t, history))
	}
}

func TestLegacyFunctionCallMapsOntoToolChoice(t *testing.T) {
	question := `"messages":[{"role":"user","content":"Weather in Delhi?"}]`
	t.Run("none", func(t *testing.T) {
		payload := chatRequestToKiro(t, `{"model":"claude-sonnet-4.5",`+legacyWeatherFunctions+`,"function_call":"none",`+question+`}`)
		if ctx := payload.ConversationState.CurrentMessage.UserInputMessage.UserInputMessageContext; ctx != nil && len(ctx.Tools) > 0 {
			t.Fatalf("function_call none still declared tools: %s", mustJSON(t, ctx))
		}
	})
	t.Run("auto", func(t *testing.T) {
		payload := chatRequestToKiro(t, `{"model":"claude-sonnet-4.5",`+legacyWeatherFunctions+`,"function_call":"auto",`+question+`}`)
		if ctx := payload.ConversationState.CurrentMessage.UserInputMessage.UserInputMessageContext; ctx == nil || len(ctx.Tools) != 1 || payload.ForcedToolChoice != "" {
			t.Fatalf("function_call auto: forced %q tools %s", payload.ForcedToolChoice, mustJSON(t, ctx))
		}
	})
	t.Run("name", func(t *testing.T) {
		payload := chatRequestToKiro(t, `{"model":"claude-sonnet-4.5",`+legacyWeatherFunctions+`,"function_call":{"name":"get_weather"},`+question+`}`)
		current := payload.ConversationState.CurrentMessage.UserInputMessage
		if payload.ForcedToolChoice != "tool" || !strings.Contains(current.Content, `The client requires the tool "getWeather"`) {
			t.Fatalf("function_call name did not force the call: forced %q content %q", payload.ForcedToolChoice, current.Content)
		}
	})
}

// A request mixing the legacy and tools forms, or a function_call OpenAI never took, is refused
// with the field it is about instead of being half read.
func TestLegacyFunctionCallingRejectsWhatItCannotMap(t *testing.T) {
	h := newStreamTestHandler(t, func(w http.ResponseWriter, _ *http.Request) {
		t.Error("Kiro was called for a refused request")
	})
	question := `"messages":[{"role":"user","content":"Weather in Delhi?"}]`
	tools := `"tools":[{"type":"function","function":{"name":"get_time"}}]`
	cases := []struct{ name, body, param, message string }{
		{"functions with tools", legacyWeatherFunctions + `,` + tools + `,` + question, "functions", "functions and tools cannot both be set"},
		{"function_call with tool_choice", legacyWeatherFunctions + `,"function_call":"auto","tool_choice":"auto",` + question, "function_call", "function_call and tool_choice cannot both be set"},
		{"function_call required", legacyWeatherFunctions + `,"function_call":"required",` + question, "function_call", "function_call must be"},
		{"function_call undeclared", legacyWeatherFunctions + `,"function_call":{"name":"get_time"},` + question, "function_call", "function_call names an undeclared function"},
		{"function_call on a user message", `"messages":[{"role":"user","content":"hi","function_call":{"name":"get_weather","arguments":"{}"}}]`, "messages", "messages[0].function_call is only allowed on an assistant message"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"claude-sonnet-4.5",`+tc.body+`}`)))
			var resp struct {
				Error struct {
					Message string      `json:"message"`
					Param   interface{} `json:"param"`
				} `json:"error"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
				t.Fatalf("decode: %v (%s)", err, rec.Body.String())
			}
			if rec.Code != http.StatusBadRequest || !strings.HasPrefix(resp.Error.Message, tc.message) || resp.Error.Param != tc.param {
				t.Fatalf("status %d message %q param %v, want 400 %q on %s", rec.Code, resp.Error.Message, resp.Error.Param, tc.message, tc.param)
			}
		})
	}
}

// twoWeatherCallsUpstream answers with two tool calls, one more than a legacy reply holds.
func twoWeatherCallsUpstream(t *testing.T) func() [][]byte {
	return func() [][]byte {
		return [][]byte{
			weatherToolFrame(t),
			awsEventStreamFrame(t, "toolUseEvent", map[string]interface{}{
				"toolUseId": "call_weather_2", "name": "get_weather", "input": `{"city":"Mumbai"}`, "stop": true,
			}),
			meteringFrame(t),
		}
	}
}

// A client that declared functions reads its call from function_call, with finish_reason
// "function_call", in a stream and in a whole reply; a reply holds one call, as OpenAI's did.
func TestLegacyFunctionsReplyWithFunctionCall(t *testing.T) {
	h, kiroBodies := capturingKiroHandler(t, twoWeatherCallsUpstream(t))
	question := `"messages":[{"role":"user","content":"Weather in Delhi and Mumbai?"}]`

	t.Run("non-stream", func(t *testing.T) {
		rec := postOK(t, h, "/v1/chat/completions", `{"model":"claude-sonnet-4.5",`+legacyWeatherFunctions+`,`+question+`}`)
		var resp struct {
			Choices []struct {
				Message      map[string]interface{} `json:"message"`
				FinishReason string                 `json:"finish_reason"`
			} `json:"choices"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatal(err)
		}
		message := resp.Choices[0].Message
		call, _ := message["function_call"].(map[string]interface{})
		if resp.Choices[0].FinishReason != "function_call" || call["name"] != "get_weather" || call["arguments"] != `{"city":"Delhi"}` {
			t.Fatalf("reply is not a legacy function_call: %s", rec.Body.String())
		}
		if _, ok := message["tool_calls"]; ok {
			t.Fatalf("legacy reply also holds tool_calls: %s", rec.Body.String())
		}
		if current := lastKiroPayload(t, kiroBodies()).ConversationState.CurrentMessage.UserInputMessage; !strings.Contains(current.Content, singleToolCallDirective) {
			t.Fatalf("Kiro was not asked for one call: %q", current.Content)
		}
	})

	t.Run("stream", func(t *testing.T) {
		rec := postOK(t, h, "/v1/chat/completions", `{"model":"claude-sonnet-4.5","stream":true,`+legacyWeatherFunctions+`,`+question+`}`)
		chunks, done := chatStreamChunks(t, rec.Body.String())
		if !done {
			t.Fatalf("stream did not finish: %s", rec.Body.String())
		}
		var calls []map[string]interface{}
		finish := ""
		for _, chunk := range chunks {
			for _, choice := range chunk.Choices {
				if _, ok := choice.Delta["tool_calls"]; ok {
					t.Fatalf("legacy stream sent tool_calls: %s", rec.Body.String())
				}
				if call, ok := choice.Delta["function_call"].(map[string]interface{}); ok {
					calls = append(calls, call)
				}
				if choice.FinishReason != nil {
					finish = *choice.FinishReason
				}
			}
		}
		if len(calls) != 1 || calls[0]["name"] != "get_weather" || calls[0]["arguments"] != `{"city":"Delhi"}` || finish != "function_call" {
			t.Fatalf("calls %v finish %q, want one get_weather function_call and finish function_call", calls, finish)
		}
	})
}

// The tools form is unchanged: tool_calls with IDs, finish_reason "tool_calls", parallel calls.
func TestToolsReplyKeepsToolCalls(t *testing.T) {
	h, kiroBodies := capturingKiroHandler(t, twoWeatherCallsUpstream(t))
	request := `"tools":[{"type":"function","function":{"name":"get_weather","parameters":{"type":"object"}}}],"messages":[{"role":"user","content":"Weather in Delhi and Mumbai?"}]`

	rec := postOK(t, h, "/v1/chat/completions", `{"model":"claude-sonnet-4.5",`+request+`}`)
	var resp struct {
		Choices []struct {
			Message      map[string]interface{} `json:"message"`
			FinishReason string                 `json:"finish_reason"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	calls, _ := resp.Choices[0].Message["tool_calls"].([]interface{})
	if resp.Choices[0].FinishReason != "tool_calls" || len(calls) != 2 || resp.Choices[0].Message["function_call"] != nil {
		t.Fatalf("tools reply changed: %s", rec.Body.String())
	}
	if current := lastKiroPayload(t, kiroBodies()).ConversationState.CurrentMessage.UserInputMessage; strings.Contains(current.Content, singleToolCallDirective) {
		t.Fatalf("tools request was limited to one call: %q", current.Content)
	}

	rec = postOK(t, h, "/v1/chat/completions", `{"model":"claude-sonnet-4.5","stream":true,`+request+`}`)
	chunks, _ := chatStreamChunks(t, rec.Body.String())
	ids := 0
	finish := ""
	for _, chunk := range chunks {
		for _, choice := range chunk.Choices {
			if _, ok := choice.Delta["function_call"]; ok {
				t.Fatalf("tools stream sent function_call: %s", rec.Body.String())
			}
			if list, ok := choice.Delta["tool_calls"].([]interface{}); ok {
				if entry, _ := list[0].(map[string]interface{}); entry["id"] != "" {
					ids++
				}
			}
			if choice.FinishReason != nil {
				finish = *choice.FinishReason
			}
		}
	}
	if ids != 2 || finish != "tool_calls" {
		t.Fatalf("tool call deltas %d finish %q, want 2 and tool_calls: %s", ids, finish, rec.Body.String())
	}
}

// The legacy form and the tools form it maps onto are the same request to every reader: the
// translator and the token estimate.
func TestLegacyFunctionCallingReadsLikeTheToolsForm(t *testing.T) {
	legacy := `{"model":"claude-sonnet-4.5",` + legacyWeatherFunctions + `,"function_call":"auto","messages":[` + legacyWeatherRound + `]}`
	tools := `{"model":"claude-sonnet-4.5","tools":[{"type":"function","function":{"name":"get_weather","description":"Current weather","parameters":{"type":"object","properties":{"city":{"type":"string"}}}}}],"tool_choice":"auto","messages":[
		{"role":"user","content":"Weather in Delhi?"},
		{"role":"assistant","content":null,"tool_calls":[{"id":"call_function_1","type":"function","function":{"name":"get_weather","arguments":"{\"city\":\"Delhi\"}"}}]},
		{"role":"tool","tool_call_id":"call_function_1","name":"get_weather","content":"WEATHER_RESULT_31C"}]}`
	var legacyReq, toolsReq OpenAIRequest
	if err := json.Unmarshal([]byte(legacy), &legacyReq); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(tools), &toolsReq); err != nil {
		t.Fatal(err)
	}
	if msg := applyLegacyFunctionCalling(&legacyReq); msg != "" {
		t.Fatal(msg)
	}
	if got, want := estimateOpenAIRequestInputTokens(&legacyReq), estimateOpenAIRequestInputTokens(&toolsReq); got != want {
		t.Fatalf("legacy estimate %d, tools estimate %d", got, want)
	}
	legacyPayload, toolsPayload := OpenAIToKiro(&legacyReq, false), OpenAIToKiro(&toolsReq, false)
	if got, want := mustJSON(t, legacyPayload.ConversationState.History), mustJSON(t, toolsPayload.ConversationState.History); string(got) != string(want) {
		t.Fatalf("legacy history %s\ntools history %s", got, want)
	}
	legacyCtx := legacyPayload.ConversationState.CurrentMessage.UserInputMessage.UserInputMessageContext
	toolsCtx := toolsPayload.ConversationState.CurrentMessage.UserInputMessage.UserInputMessageContext
	if got, want := mustJSON(t, legacyCtx), mustJSON(t, toolsCtx); string(got) != string(want) {
		t.Fatalf("legacy context %s\ntools context %s", got, want)
	}
}

// A function message that names its call's ID keeps it, as LiteLLM reads one.
func TestLegacyFunctionResultKeepsAnExplicitToolCallID(t *testing.T) {
	req := OpenAIRequest{Messages: []OpenAIMessage{
		{Role: "assistant", ToolCalls: []ToolCall{{ID: "call_a", Type: "function"}}},
		{Role: "function", Name: "read", ToolCallID: "call_a", Content: "data"},
	}}
	if msg := applyLegacyFunctionCalling(&req); msg != "" {
		t.Fatal(msg)
	}
	if got := req.Messages[1]; got.Role != "tool" || got.ToolCallID != "call_a" {
		t.Fatalf("function message = %+v, want a tool message answering call_a", got)
	}
}
