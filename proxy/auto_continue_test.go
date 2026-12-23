package proxy

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"kiro-proxy/config"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
)

type scriptedHop struct {
	thinking []string
	// signature and redacted follow the thinking, as Kiro's reasoning events would.
	signature string
	redacted  []string
	text      []string
	tools     []KiroToolUse
	stop      string
	in, out   int
	credits   float64
	cache     [2]int
	err       error
	// followup is reported as the payload a hosted-search round sent.
	followup *KiroPayload
}

type scriptedKiro struct {
	hops     []scriptedHop
	payloads []*KiroPayload
}

func (s *scriptedKiro) call(_ context.Context, _ *config.Account, payload *KiroPayload, cb *KiroStreamCallback) error {
	hop := s.hops[len(s.payloads)]
	s.payloads = append(s.payloads, payload)
	for _, text := range hop.thinking {
		cb.OnText(text, true)
	}
	if hop.signature != "" && cb.OnThinkingSignature != nil {
		cb.OnThinkingSignature(hop.signature)
	}
	for _, data := range hop.redacted {
		if cb.OnRedactedThinking != nil {
			cb.OnRedactedThinking(data)
		}
	}
	for _, text := range hop.text {
		cb.OnText(text, false)
	}
	for _, tool := range hop.tools {
		cb.OnToolUse(tool)
	}
	if hop.followup != nil && cb.onFollowupPayload != nil {
		cb.onFollowupPayload(hop.followup)
	}
	if hop.err != nil {
		if hop.credits > 0 {
			cb.OnCredits(hop.credits)
		}
		return hop.err
	}
	cb.OnStopReason(hop.stop)
	if hop.credits > 0 {
		cb.OnCredits(hop.credits)
	}
	if hop.cache != [2]int{} && cb.OnCacheUsage != nil {
		cb.OnCacheUsage(hop.cache[0], hop.cache[1])
	}
	cb.OnComplete(hop.in, hop.out)
	return nil
}

type continueRecorder struct {
	text, thinking string
	tools          []KiroToolUse
	stop           string
	stopCalls      int
	in, out        int
	credits        float64
	cache          [2]int
	cacheCalls     int
}

func (r *continueRecorder) callback() *KiroStreamCallback {
	return &KiroStreamCallback{
		OnText: func(text string, isThinking bool) {
			if isThinking {
				r.thinking += text
			} else {
				r.text += text
			}
		},
		OnToolUse:    func(tu KiroToolUse) { r.tools = append(r.tools, tu) },
		OnStopReason: func(reason string) { r.stop = reason; r.stopCalls++ },
		OnCredits:    func(c float64) { r.credits = c },
		OnCacheUsage: func(read, write int) { r.cache = [2]int{read, write}; r.cacheCalls++ },
		OnComplete:   func(in, out int) { r.in, r.out = in, out },
	}
}

func runScriptedContinue(t *testing.T, payload *KiroPayload, maxContinuations int, hops ...scriptedHop) (*continueRecorder, *scriptedKiro, error) {
	t.Helper()
	script := &scriptedKiro{hops: hops}
	rec := &continueRecorder{}
	err := runAutoContinue(context.Background(), nil, payload, rec.callback(), script.call, maxContinuations)
	return rec, script, err
}

func TestAutoContinueAppendsContinuationToSameAnswer(t *testing.T) {
	payload := testKiroPayload()
	rec, script, err := runScriptedContinue(t, payload, 3,
		scriptedHop{text: []string{"Part one, "}, stop: "max_tokens", in: 100, out: 8192, credits: 0.5},
		scriptedHop{text: []string{"part two."}, stop: "end_turn", in: 150, out: 20, credits: 0.25},
	)
	if err != nil {
		t.Fatalf("runAutoContinue: %v", err)
	}
	if len(script.payloads) != 2 {
		t.Fatalf("upstream calls = %d, want 2", len(script.payloads))
	}
	if rec.text != "Part one, part two." {
		t.Fatalf("text = %q", rec.text)
	}
	if rec.stop != "end_turn" || rec.stopCalls != 1 {
		t.Fatalf("stop = %q (%d calls), want the last hop's reason once", rec.stop, rec.stopCalls)
	}
	if rec.in != 250 || rec.out != 8212 || rec.credits != 0.75 {
		t.Fatalf("usage in=%d out=%d credits=%v, want sums across hops", rec.in, rec.out, rec.credits)
	}

	next := script.payloads[1]
	history := next.ConversationState.History
	if len(history) < 2 {
		t.Fatalf("continuation history = %#v", history)
	}
	user, assistant := history[len(history)-2], history[len(history)-1]
	if user.UserInputMessage == nil || user.UserInputMessage.Content != "hello" {
		t.Fatalf("history must replay the original user turn, got %#v", user)
	}
	if assistant.AssistantResponseMessage == nil || assistant.AssistantResponseMessage.Content != "Part one, " {
		t.Fatalf("history must hold the partial answer, got %#v", assistant)
	}
	if got := next.ConversationState.CurrentMessage.UserInputMessage.Content; got != autoContinuePrompt {
		t.Fatalf("continuation prompt = %q", got)
	}
	if len(payload.ConversationState.History) != 0 || payload.ConversationState.CurrentMessage.UserInputMessage.Content != "hello" {
		t.Fatalf("the original payload must stay untouched")
	}
}

func TestAutoContinueAcceptsEveryOutputCapSpelling(t *testing.T) {
	for _, reason := range []string{"max_tokens", "MAX_TOKENS", "length", "max_output_tokens"} {
		_, script, err := runScriptedContinue(t, testKiroPayload(), 3,
			scriptedHop{text: []string{"a"}, stop: reason},
			scriptedHop{text: []string{"b"}, stop: "end_turn"},
		)
		if err != nil || len(script.payloads) != 2 {
			t.Fatalf("reason %q: calls=%d err=%v, want a continuation", reason, len(script.payloads), err)
		}
	}
}

func TestAutoContinueStopsAtConfiguredCap(t *testing.T) {
	capped := scriptedHop{text: []string{"more "}, stop: "max_tokens"}
	rec, script, err := runScriptedContinue(t, testKiroPayload(), 2, capped, capped, capped, capped)
	if err != nil {
		t.Fatalf("runAutoContinue: %v", err)
	}
	if len(script.payloads) != 3 {
		t.Fatalf("upstream calls = %d, want 1 + 2 continuations", len(script.payloads))
	}
	if rec.stop != "max_tokens" || rec.text != "more more more " {
		t.Fatalf("stop=%q text=%q", rec.stop, rec.text)
	}
	if got := script.payloads[2].ConversationState.History; got[len(got)-1].AssistantResponseMessage.Content != "more more " {
		t.Fatalf("later continuations carry the whole answer so far, got %#v", got[len(got)-1])
	}
}

func TestAutoContinueSkipsTurnsThatCallTools(t *testing.T) {
	rec, script, err := runScriptedContinue(t, testKiroPayload(), 3,
		scriptedHop{text: []string{"calling"}, tools: []KiroToolUse{{ToolUseID: "t1", Name: "Read"}}, stop: "max_tokens"},
		scriptedHop{text: []string{"never"}, stop: "end_turn"},
	)
	if err != nil || len(script.payloads) != 1 || len(rec.tools) != 1 {
		t.Fatalf("calls=%d tools=%d err=%v, want no continuation after a tool call", len(script.payloads), len(rec.tools), err)
	}
}

func TestAutoContinueSkipsOtherStopReasons(t *testing.T) {
	for _, reason := range []string{"", "end_turn", "stop_sequence", "content_filter"} {
		_, script, _ := runScriptedContinue(t, testKiroPayload(), 3,
			scriptedHop{text: []string{"done"}, stop: reason},
			scriptedHop{text: []string{"never"}, stop: "end_turn"},
		)
		if len(script.payloads) != 1 {
			t.Fatalf("reason %q continued", reason)
		}
	}
}

func TestAutoContinueDoesNotResumeInsideThinking(t *testing.T) {
	rec, script, _ := runScriptedContinue(t, testKiroPayload(), 3,
		scriptedHop{text: []string{"<thinking>still reasoning"}, stop: "max_tokens"},
		scriptedHop{text: []string{"never"}, stop: "end_turn"},
	)
	if len(script.payloads) != 1 || rec.stop != "max_tokens" {
		t.Fatalf("calls=%d stop=%q, a turn cut inside thinking must end as is", len(script.payloads), rec.stop)
	}
	_, script, _ = runScriptedContinue(t, testKiroPayload(), 3,
		scriptedHop{thinking: []string{"only reasoning"}, stop: "max_tokens"},
		scriptedHop{text: []string{"never"}, stop: "end_turn"},
	)
	if len(script.payloads) != 1 {
		t.Fatalf("a turn without answer text must not continue")
	}
}

func TestAutoContinueDropsReasoningFromContinuations(t *testing.T) {
	rec, script, err := runScriptedContinue(t, testKiroPayload(), 3,
		scriptedHop{thinking: []string{"plan"}, text: []string{"<thinking>inline</thinking>Answer "}, stop: "max_tokens"},
		scriptedHop{thinking: []string{"again"}, text: []string{"<thinking>re", "think</thinking>", "goes on."}, stop: "end_turn"},
	)
	if err != nil || len(script.payloads) != 2 {
		t.Fatalf("calls=%d err=%v", len(script.payloads), err)
	}
	if rec.thinking != "plan" {
		t.Fatalf("thinking = %q, want only the first hop's reasoning", rec.thinking)
	}
	if rec.text != "<thinking>inline</thinking>Answer goes on." {
		t.Fatalf("text = %q, want the first hop raw and the continuation without thinking", rec.text)
	}
	history := script.payloads[1].ConversationState.History
	if got := history[len(history)-1].AssistantResponseMessage.Content; got != "Answer " {
		t.Fatalf("partial answer = %q, want answer text without thinking", got)
	}
}

func TestAutoContinueEndsWithPartialAnswerWhenContinuationFails(t *testing.T) {
	rec, script, err := runScriptedContinue(t, testKiroPayload(), 3,
		scriptedHop{text: []string{"Part one, "}, stop: "max_tokens", in: 10, out: 8192},
		scriptedHop{text: []string{"par"}, err: errUpstreamTruncatedResponse},
	)
	if err != nil {
		t.Fatalf("a failed continuation must not fail the answer, got %v", err)
	}
	if len(script.payloads) != 2 || rec.text != "Part one, par" {
		t.Fatalf("calls=%d text=%q", len(script.payloads), rec.text)
	}
	if rec.stop != "max_tokens" || rec.out != 8192 {
		t.Fatalf("stop=%q out=%d, want the last completed hop", rec.stop, rec.out)
	}
}

func TestAutoContinuePropagatesFirstHopErrorAndClientCancel(t *testing.T) {
	boom := errors.New("boom")
	_, _, err := runScriptedContinue(t, testKiroPayload(), 3, scriptedHop{err: boom})
	if !errors.Is(err, boom) {
		t.Fatalf("first hop error = %v, want it returned for the handler's retry logic", err)
	}
	_, _, err = runScriptedContinue(t, testKiroPayload(), 3,
		scriptedHop{text: []string{"a"}, stop: "max_tokens"},
		scriptedHop{err: context.Canceled},
	)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("client cancel = %v, want context.Canceled", err)
	}
}

func TestAutoContinueRespectsClientOutputBudget(t *testing.T) {
	payload := testKiroPayload()
	payload.InferenceConfig = &InferenceConfig{MaxTokens: 10000, Temperature: 0.5}
	_, script, _ := runScriptedContinue(t, payload, 3,
		scriptedHop{text: []string{"a"}, stop: "max_tokens", out: 8192},
		scriptedHop{text: []string{"b"}, stop: "end_turn"},
	)
	if len(script.payloads) != 2 {
		t.Fatalf("calls = %d, want a continuation within budget", len(script.payloads))
	}
	if got := script.payloads[1].InferenceConfig; got == nil || got.MaxTokens != 1808 || got.Temperature != 0.5 {
		t.Fatalf("continuation inference config = %#v, want the remaining budget", got)
	}
	if payload.InferenceConfig.MaxTokens != 10000 {
		t.Fatalf("the original inference config must stay untouched")
	}

	payload.InferenceConfig.MaxTokens = 8192
	_, script, _ = runScriptedContinue(t, payload, 3,
		scriptedHop{text: []string{"a"}, stop: "max_tokens", out: 8192},
		scriptedHop{text: []string{"b"}, stop: "end_turn"},
	)
	if len(script.payloads) != 1 {
		t.Fatalf("a turn that used the client's whole max_tokens must not continue")
	}
}

func TestAutoContinueKeepsDeclaredToolsAndMovesToolResultsToHistory(t *testing.T) {
	payload := markupTestPayload()
	ctx := payload.ConversationState.CurrentMessage.UserInputMessage.UserInputMessageContext
	ctx.ToolResults = []KiroToolResult{{ToolUseID: "t1", Status: "success", Content: []KiroResultContent{{Text: "file body"}}}}
	payload.ConversationState.History = []KiroHistoryMessage{
		{UserInputMessage: &KiroUserInputMessage{Content: "read it"}},
		{AssistantResponseMessage: &KiroAssistantResponseMessage{ToolUses: []KiroToolUse{{ToolUseID: "t1", Name: "read_file", Input: map[string]interface{}{}}}}},
	}
	_, script, _ := runScriptedContinue(t, payload, 3,
		scriptedHop{text: []string{"Summary "}, stop: "max_tokens"},
		scriptedHop{text: []string{"end"}, stop: "end_turn"},
	)
	next := script.payloads[1]
	current := next.ConversationState.CurrentMessage.UserInputMessage
	if current.UserInputMessageContext == nil || len(current.UserInputMessageContext.Tools) != 1 || len(current.UserInputMessageContext.ToolResults) != 0 {
		t.Fatalf("continuation context = %#v, want declared tools only", current.UserInputMessageContext)
	}
	if len(ctx.ToolResults) != 1 || payload.ConversationState.History[1].AssistantResponseMessage.ToolUses == nil {
		t.Fatalf("the original payload's tool state must stay untouched")
	}
	for _, msg := range next.ConversationState.History {
		if msg.UserInputMessage != nil && msg.UserInputMessage.UserInputMessageContext != nil && len(msg.UserInputMessage.UserInputMessageContext.Tools) > 0 {
			t.Fatalf("history turns must not redeclare tools: %#v", msg.UserInputMessage)
		}
	}
}

func TestCallKiroAutoContinueIsOffByDefault(t *testing.T) {
	if err := config.Init(tempDBPath(t)); err != nil {
		t.Fatalf("config.Init: %v", err)
	}
	script := &scriptedKiro{hops: []scriptedHop{
		{text: []string{"a"}, stop: "max_tokens"},
		{text: []string{"b"}, stop: "end_turn"},
	}}
	rec := &continueRecorder{}
	if err := callKiroAutoContinue(context.Background(), nil, testKiroPayload(), rec.callback(), script.call); err != nil {
		t.Fatalf("call: %v", err)
	}
	if len(script.payloads) != 1 || rec.stop != "max_tokens" {
		t.Fatalf("calls=%d stop=%q, want a plain single call while disabled", len(script.payloads), rec.stop)
	}
}

// continuationUpstream answers the first request with a capped turn and the second with the rest.
func continuationUpstream(t *testing.T, bodies *[]string) http.HandlerFunc {
	var mu sync.Mutex
	var calls atomic.Int32
	return func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		mu.Lock()
		*bodies = append(*bodies, string(body))
		mu.Unlock()
		if calls.Add(1) == 1 {
			writeFrames(w,
				awsEventStreamFrame(t, "assistantResponseEvent", map[string]interface{}{"content": "The first half of a long answer, "}),
				awsEventStreamFrame(t, "metadataEvent", map[string]interface{}{"stopReason": "max_tokens", "usage": map[string]interface{}{"inputTokens": 100, "outputTokens": 8192}}),
			)
			return
		}
		writeFrames(w,
			awsEventStreamFrame(t, "assistantResponseEvent", map[string]interface{}{"content": "and the second half."}),
			awsEventStreamFrame(t, "metadataEvent", map[string]interface{}{"stopReason": "end_turn", "usage": map[string]interface{}{"inputTokens": 130, "outputTokens": 40}}),
		)
	}
}

const continuedAnswer = "The first half of a long answer, and the second half."

func enableAutoContinueForTest(t *testing.T) {
	t.Helper()
	if err := config.UpdateAutoContinue(true); err != nil {
		t.Fatalf("enable auto-continue: %v", err)
	}
}

func TestClaudeNonStreamAutoContinuesCappedAnswer(t *testing.T) {
	var bodies []string
	h := newStreamTestHandler(t, continuationUpstream(t, &bodies))
	enableAutoContinueForTest(t)

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/v1/messages", nil)
	h.handleClaudeNonStream(rec, req, testKiroPayload(), "claude-sonnet-4.5", false, claudeThinkingResponseOptions{}, 1, nil, nil)

	var resp ClaudeResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode: %v body=%s", err, rec.Body.String())
	}
	if len(bodies) != 2 || !strings.Contains(bodies[1], "The first half of a long answer, ") {
		t.Fatalf("upstream bodies = %d, want a continuation carrying the partial answer", len(bodies))
	}
	if len(resp.Content) != 1 || resp.Content[0].Text != continuedAnswer {
		t.Fatalf("content = %#v, want one concatenated text block", resp.Content)
	}
	if resp.StopReason != "end_turn" || resp.Usage.OutputTokens != 8232 || resp.Usage.InputTokens != 230 {
		t.Fatalf("stop=%q usage=%#v", resp.StopReason, resp.Usage)
	}
}

func TestClaudeStreamAutoContinuesInSameTextBlock(t *testing.T) {
	var bodies []string
	h := newStreamTestHandler(t, continuationUpstream(t, &bodies))
	enableAutoContinueForTest(t)

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/v1/messages", nil)
	h.handleClaudeStream(rec, req, testKiroPayload(), "claude-sonnet-4.5", false, claudeThinkingResponseOptions{}, 1, nil, nil)

	body := rec.Body.String()
	if got := collectClaudeTextDeltas(t, body); got != continuedAnswer {
		t.Fatalf("text = %q", got)
	}
	if n := strings.Count(body, "event: content_block_start"); n != 1 {
		t.Fatalf("content blocks = %d, want the continuation inside the first block; body=%s", n, body)
	}
	if !strings.Contains(body, `"stop_reason":"end_turn"`) || !strings.Contains(body, "event: message_stop") {
		t.Fatalf("expected end_turn and message_stop, body=%s", body)
	}
}

func TestOpenAIAutoContinuesCappedAnswer(t *testing.T) {
	var bodies []string
	h := newStreamTestHandler(t, continuationUpstream(t, &bodies))
	enableAutoContinueForTest(t)

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	h.handleOpenAIStream(rec, req, testKiroPayload(), "claude-sonnet-4.5", false, 1, nil)
	body := rec.Body.String()
	if got := collectOpenAIContentDeltas(t, body); got != continuedAnswer {
		t.Fatalf("stream text = %q", got)
	}
	if !strings.Contains(body, `"finish_reason":"stop"`) {
		t.Fatalf("expected finish_reason stop, body=%s", body)
	}

	bodies = nil
	h = newStreamTestHandler(t, continuationUpstream(t, &bodies))
	enableAutoContinueForTest(t)
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	h.handleOpenAINonStream(rec, req, testKiroPayload(), "claude-sonnet-4.5", false, 1, nil)
	var resp struct {
		Choices []struct {
			Message      struct{ Content string } `json:"message"`
			FinishReason string                   `json:"finish_reason"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil || len(resp.Choices) != 1 {
		t.Fatalf("decode: %v body=%s", err, rec.Body.String())
	}
	if resp.Choices[0].Message.Content != continuedAnswer || resp.Choices[0].FinishReason != "stop" {
		t.Fatalf("choice = %#v", resp.Choices[0])
	}
}

func TestAutoContinueSettingsRoundTrip(t *testing.T) {
	if err := config.Init(tempDBPath(t)); err != nil {
		t.Fatalf("config.Init: %v", err)
	}
	h := &Handler{}

	rec := httptest.NewRecorder()
	h.apiUpdateSettings(rec, httptest.NewRequest(http.MethodPost, "/admin/api/settings", strings.NewReader(`{"autoContinue":true,"autoContinueMax":5}`)))
	if rec.Code != http.StatusOK {
		t.Fatalf("update status=%d body=%s", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	h.apiGetSettings(rec, httptest.NewRequest(http.MethodGet, "/admin/api/settings", nil))
	var got map[string]interface{}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if got["autoContinue"] != true || got["autoContinueMax"] != float64(5) {
		t.Fatalf("settings = %#v", got)
	}

	for _, bad := range []string{`{"autoContinueMax":0}`, `{"autoContinueMax":11}`} {
		rec = httptest.NewRecorder()
		h.apiUpdateSettings(rec, httptest.NewRequest(http.MethodPost, "/admin/api/settings", strings.NewReader(bad)))
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("%s: status=%d, want 400", bad, rec.Code)
		}
	}
	if config.GetAutoContinueMax() != 5 {
		t.Fatalf("a rejected update must not change the cap, got %d", config.GetAutoContinueMax())
	}
}

func TestResponsesAutoContinuesCappedAnswer(t *testing.T) {
	var bodies []string
	h := newStreamTestHandler(t, continuationUpstream(t, &bodies))
	enableAutoContinueForTest(t)

	prepared := &responsesPreparedRequest{OpenAIRequest: OpenAIRequest{Model: "claude-sonnet-4.5"}}
	rec := httptest.NewRecorder()
	h.handleOpenAIResponsesNonStream(context.Background(), rec, testKiroPayload(), prepared, false, 1, nil)

	var resp struct {
		Status     string `json:"status"`
		OutputText string `json:"output_text"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode: %v body=%s", err, rec.Body.String())
	}
	if len(bodies) != 2 || resp.OutputText != continuedAnswer || resp.Status != "completed" {
		t.Fatalf("calls=%d response=%#v body=%s", len(bodies), resp, rec.Body.String())
	}
}

func TestAutoContinuePayloadKeepsStructuredToolHistory(t *testing.T) {
	setStructuredToolHistoryForTest(t, true)

	var tool KiroToolWrapper
	tool.ToolSpecification.Name = "readFile"
	base := &KiroPayload{}
	base.ConversationState.History = []KiroHistoryMessage{
		{UserInputMessage: &KiroUserInputMessage{Content: "read a.txt"}},
		{AssistantResponseMessage: &KiroAssistantResponseMessage{ToolUses: []KiroToolUse{{ToolUseID: "t1", Name: "readFile", Input: map[string]interface{}{"path": "a.txt"}}}}},
	}
	base.ConversationState.CurrentMessage.UserInputMessage = KiroUserInputMessage{
		Content: "summarize it",
		UserInputMessageContext: &UserInputMessageContext{
			Tools:       []KiroToolWrapper{tool},
			ToolResults: []KiroToolResult{{ToolUseID: "t1", Status: "success", Content: []KiroResultContent{{Text: "hello"}}}},
		},
	}

	next := buildContinuationPayload(base, "partial answer", 100)

	uses, results := 0, 0
	for _, msg := range next.ConversationState.History {
		if msg.AssistantResponseMessage != nil {
			uses += len(msg.AssistantResponseMessage.ToolUses)
		}
		if msg.UserInputMessage != nil && msg.UserInputMessage.UserInputMessageContext != nil {
			results += len(msg.UserInputMessage.UserInputMessageContext.ToolResults)
		}
	}
	if uses != 1 || results != 1 {
		t.Fatalf("continuation history narrated the tool pair: toolUses=%d toolResults=%d", uses, results)
	}
}

func TestAutoContinueSumsCacheUsageAcrossHops(t *testing.T) {
	rec, _, err := runScriptedContinue(t, testKiroPayload(), 3,
		scriptedHop{text: []string{"Part one, "}, stop: "max_tokens", in: 100, out: 8192, cache: [2]int{80, 10}},
		scriptedHop{text: []string{"part two."}, stop: "end_turn", in: 150, out: 20, cache: [2]int{120, 20}},
	)
	if err != nil {
		t.Fatalf("runAutoContinue: %v", err)
	}
	if rec.in != 250 || rec.cache != [2]int{200, 30} || rec.cacheCalls != 1 {
		t.Fatalf("in=%d cache=%v (%d calls), want cache summed like input and reported once", rec.in, rec.cache, rec.cacheCalls)
	}
}

func TestAutoContinueInfersCapWhenUpstreamSendsNoStopReason(t *testing.T) {
	rec, script, err := runScriptedContinue(t, testKiroPayload(), 3,
		scriptedHop{text: []string{"Part one, "}, in: 100, out: 8192},
		scriptedHop{text: []string{"part two."}, in: 150, out: 20},
	)
	if err != nil {
		t.Fatalf("runAutoContinue: %v", err)
	}
	if len(script.payloads) != 2 || rec.text != "Part one, part two." {
		t.Fatalf("calls=%d text=%q, want a continuation after a stop-reason-less hop at the cap", len(script.payloads), rec.text)
	}
}

func TestAutoContinueDoesNotContinueShortAnswerWithoutStopReason(t *testing.T) {
	_, script, err := runScriptedContinue(t, testKiroPayload(), 3,
		scriptedHop{text: []string{"Done."}, in: 100, out: 900},
	)
	if err != nil {
		t.Fatalf("runAutoContinue: %v", err)
	}
	if len(script.payloads) != 1 {
		t.Fatalf("calls=%d, a short answer without a stop reason is finished", len(script.payloads))
	}
}

func TestAutoContinueDropsTextThatRepeatsTheAnswerEnd(t *testing.T) {
	rec, _, err := runScriptedContinue(t, testKiroPayload(), 3,
		scriptedHop{text: []string{"Intro.\nThe quick brown fox ju"}, stop: "max_tokens"},
		scriptedHop{text: []string{"The quick brown", " fox jumps over the dog."}, stop: "end_turn"},
	)
	if err != nil {
		t.Fatalf("runAutoContinue: %v", err)
	}
	if want := "Intro.\nThe quick brown fox jumps over the dog."; rec.text != want {
		t.Fatalf("text = %q, want %q", rec.text, want)
	}
}

func TestAutoContinueKeepsShortOrAbsentOverlap(t *testing.T) {
	for _, tc := range []struct{ first, next, want string }{
		{"one two ", "two three", "one two two three"},
		{"Part one, ", "part two.", "Part one, part two."},
		{"```\n\n\n\n\n\n\n\n", "\n\n\n\n\n\n\n\ncode", "```\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\ncode"},
	} {
		rec, _, err := runScriptedContinue(t, testKiroPayload(), 3,
			scriptedHop{text: []string{tc.first}, stop: "max_tokens"},
			scriptedHop{text: []string{tc.next}, stop: "end_turn"},
		)
		if err != nil || rec.text != tc.want {
			t.Fatalf("text = %q err=%v, want %q", rec.text, err, tc.want)
		}
	}
}

func TestAutoContinueKeepsWholeLineRepeatAfterALineBreakCut(t *testing.T) {
	for _, tc := range []struct{ name, first, next, want string }{
		{
			"identical next line",
			"func main() {\n    fmt.Println(\"done\")\n",
			"    fmt.Println(\"done\")\n}\n",
			"func main() {\n    fmt.Println(\"done\")\n    fmt.Println(\"done\")\n}\n",
		},
		{
			"partial line restart is still cut",
			"func main() {\n    fmt.Println(\"done\")\n",
			"fmt.Println(\"done\")\n    os.Exit(0)\n}\n",
			"func main() {\n    fmt.Println(\"done\")\n    os.Exit(0)\n}\n",
		},
		{
			"mid-line cut restart is still cut",
			"Intro.\nThe quick brown fox ju",
			"The quick brown fox jumps.",
			"Intro.\nThe quick brown fox jumps.",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec, _, err := runScriptedContinue(t, testKiroPayload(), 3,
				scriptedHop{text: []string{tc.first}, stop: "max_tokens"},
				scriptedHop{text: []string{tc.next}, stop: "end_turn"},
			)
			if err != nil || rec.text != tc.want {
				t.Fatalf("text = %q err=%v, want %q", rec.text, err, tc.want)
			}
		})
	}
}

func TestAutoContinueTrimsOnlyTheOpeningOfALongContinuation(t *testing.T) {
	head := strings.Repeat("x", 2000) + "the closing line of part one"
	rest := strings.Repeat("y", 3000) + " the closing line of part one again"
	rec, _, err := runScriptedContinue(t, testKiroPayload(), 3,
		scriptedHop{text: []string{head}, stop: "max_tokens"},
		scriptedHop{text: []string{"the closing line ", "of part one", rest[:1500], rest[1500:]}, stop: "end_turn"},
	)
	if err != nil {
		t.Fatalf("runAutoContinue: %v", err)
	}
	if rec.text != head+rest {
		t.Fatalf("text has %d bytes, want %d with only the opening repeat removed", len(rec.text), len(head+rest))
	}
}

func TestAutoContinueFlushesHeldTextBeforeAToolCall(t *testing.T) {
	var order []string
	script := &scriptedKiro{hops: []scriptedHop{
		{text: []string{"long answer so far"}, stop: "max_tokens"},
		{text: []string{" and more"}, tools: []KiroToolUse{{ToolUseID: "t1", Name: "Read"}}, stop: "tool_use"},
	}}
	cb := &KiroStreamCallback{
		OnText:    func(text string, _ bool) { order = append(order, "text:"+text) },
		OnToolUse: func(KiroToolUse) { order = append(order, "tool") },
	}
	if err := runAutoContinue(context.Background(), nil, testKiroPayload(), cb, script.call, 3); err != nil {
		t.Fatalf("runAutoContinue: %v", err)
	}
	if got := strings.Join(order, "|"); got != "text:long answer so far|text: and more|tool" {
		t.Fatalf("order = %s", got)
	}
}

func searchFollowupPayload(base *KiroPayload, query, results string) *KiroPayload {
	return buildWebSearchFollowupPayload(base,
		[]KiroToolUse{{ToolUseID: "ws-" + query, Name: webSearchToolName, Input: map[string]interface{}{"query": query}}},
		[]KiroToolResult{{ToolUseID: "ws-" + query, Status: "success", Content: []KiroResultContent{{Text: results}}}},
		"",
	)
}

func TestAutoContinueReplaysHostedSearchResults(t *testing.T) {
	payload := testKiroPayload()
	followup := searchFollowupPayload(payload, "kiro", "SEARCH RESULT: kiro is an IDE")
	_, script, err := runScriptedContinue(t, payload, 3,
		scriptedHop{text: []string{"Kiro is "}, followup: followup, stop: "max_tokens"},
		scriptedHop{text: []string{"an IDE."}, stop: "end_turn"},
	)
	if err != nil || len(script.payloads) != 2 {
		t.Fatalf("calls=%d err=%v", len(script.payloads), err)
	}
	encoded, _ := json.Marshal(script.payloads[1])
	if !strings.Contains(string(encoded), "SEARCH RESULT: kiro is an IDE") {
		t.Fatalf("continuation lost the search results: %s", encoded)
	}
	history := script.payloads[1].ConversationState.History
	if last := history[len(history)-1].AssistantResponseMessage; last == nil || last.Content != "Kiro is " {
		t.Fatalf("history must end with the answer so far, got %#v", history[len(history)-1])
	}
	if got := script.payloads[1].ConversationState.CurrentMessage.UserInputMessage.Content; got != autoContinuePrompt {
		t.Fatalf("continuation prompt = %q", got)
	}
}

func TestAutoContinueReplaysSearchMadeDuringAContinuation(t *testing.T) {
	payload := testKiroPayload()
	rec, script, err := runScriptedContinue(t, payload, 3,
		scriptedHop{text: []string{"first part "}, stop: "max_tokens"},
		scriptedHop{text: []string{"second part "}, stop: "max_tokens"},
		scriptedHop{text: []string{"third part"}, stop: "end_turn"},
	)
	if err != nil || rec.text != "first part second part third part" {
		t.Fatalf("text=%q err=%v", rec.text, err)
	}

	searched := searchFollowupPayload(script.payloads[1], "later", "LATER RESULT")
	_, script, err = runScriptedContinue(t, payload, 3,
		scriptedHop{text: []string{"first part "}, stop: "max_tokens"},
		scriptedHop{text: []string{"second part "}, followup: searched, stop: "max_tokens"},
		scriptedHop{text: []string{"third part"}, stop: "end_turn"},
	)
	if err != nil {
		t.Fatalf("runAutoContinue: %v", err)
	}
	third := script.payloads[2]
	encoded, _ := json.Marshal(third)
	if !strings.Contains(string(encoded), "LATER RESULT") {
		t.Fatalf("third call lost the continuation's search results: %s", encoded)
	}
	if n := strings.Count(string(encoded), "first part"); n != 1 {
		t.Fatalf("the first part appears %d times, want once: %s", n, encoded)
	}
	history := third.ConversationState.History
	if last := history[len(history)-1].AssistantResponseMessage; last == nil || last.Content != "second part " {
		t.Fatalf("history must end with the text written after the search, got %#v", history[len(history)-1])
	}
}

func TestAutoContinueCountsUsageOfAFailedContinuation(t *testing.T) {
	rec, _, err := runScriptedContinue(t, testKiroPayload(), 3,
		scriptedHop{text: []string{"part one "}, stop: "max_tokens", in: 100, out: 8192, credits: 0.5},
		scriptedHop{text: []string{"part two"}, credits: 0.25, err: errors.New("stream cut")},
	)
	if err != nil {
		t.Fatalf("runAutoContinue: %v", err)
	}
	if rec.text != "part one part two" || rec.stop != "max_tokens" {
		t.Fatalf("text=%q stop=%q", rec.text, rec.stop)
	}
	if rec.credits != 0.75 {
		t.Fatalf("credits = %v, want the failed hop's credits counted too", rec.credits)
	}
}

// searchThenCapUpstream searches once, writes a capped answer, then continues with a repeat of its end.
func searchThenCapUpstream(t *testing.T, bodies *[]string) http.HandlerFunc {
	var mu sync.Mutex
	return func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		mu.Lock()
		*bodies = append(*bodies, string(body))
		call := len(*bodies)
		mu.Unlock()
		switch call {
		case 1:
			w.Write(awsEventStreamFrame(t, "toolUseEvent", map[string]interface{}{"toolUseId": "ws", "name": "web_search", "input": `{"query":"kiro"}`, "stop": true}))
		case 2:
			writeFrames(w,
				awsEventStreamFrame(t, "assistantResponseEvent", map[string]interface{}{"content": "According to the source, Kiro ships an agen"}),
				awsEventStreamFrame(t, "metadataEvent", map[string]interface{}{"stopReason": "max_tokens", "usage": map[string]interface{}{"inputTokens": 100, "outputTokens": 8192}}),
			)
		default:
			writeFrames(w,
				awsEventStreamFrame(t, "assistantResponseEvent", map[string]interface{}{"content": "Kiro ships an agentic IDE."}),
				awsEventStreamFrame(t, "metadataEvent", map[string]interface{}{"stopReason": "end_turn", "usage": map[string]interface{}{"inputTokens": 130, "outputTokens": 40}}),
			)
		}
	}
}

func TestHostedSearchAutoContinueKeepsSourcesAndDropsRepeat(t *testing.T) {
	for _, path := range []string{"/v1/chat/completions", "/v1/responses"} {
		t.Run(path, func(t *testing.T) {
			var bodies []string
			h := newStreamTestHandler(t, searchThenCapUpstream(t, &bodies))
			enableAutoContinueForTest(t)
			h.pool.RecordSuccess("only")
			stubRestTransport(t, func(*http.Request) (*http.Response, error) {
				return jsonResponse(200, `{"result":{"content":[{"type":"text","text":"{\"results\":[{\"title\":\"Kiro\",\"url\":\"https://example.com/kiro\",\"snippet\":\"UNIQUE-SNIPPET\"}]}"}]}}`), nil
			})
			req := `{"model":"claude-sonnet-4.5","stream":true,"store":false,"input":"search","messages":[{"role":"user","content":"search"}],"tools":[{"type":"web_search"}]}`
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, httptest.NewRequest("POST", path, strings.NewReader(req)))
			if rec.Code != 200 || len(bodies) != 3 {
				t.Fatalf("status=%d calls=%d body=%s", rec.Code, len(bodies), rec.Body.String())
			}
			if !strings.Contains(bodies[2], "UNIQUE-SNIPPET") {
				t.Fatalf("continuation request lost the search results: %s", bodies[2])
			}
			body := rec.Body.String()
			const want = "According to the source, Kiro ships an agentic IDE."
			if path == "/v1/chat/completions" {
				if got := collectOpenAIContentDeltas(t, body); got != want {
					t.Fatalf("text = %q, want %q", got, want)
				}
			} else if !strings.Contains(body, `"output_text":"`+want+`"`) {
				t.Fatalf("output_text is not %q: %s", want, body)
			}
		})
	}
}

// TestAutoContinueClosesACallItsBrokenContinuationOpened: the turn ends as a cut answer, so a call
// the client already sees must end too.
func TestAutoContinueClosesACallItsBrokenContinuationOpened(t *testing.T) {
	rec := &continueRecorder{}
	cb := rec.callback()
	var log []string
	cb.OnToolInput = func(in KiroToolInput) { log = append(log, "input "+in.ToolUseID) }
	cb.OnToolCut = func(in KiroToolInput) { log = append(log, "cut "+in.ToolUseID) }
	hop := 0
	err := runAutoContinue(context.Background(), nil, testKiroPayload(), cb, func(_ context.Context, _ *config.Account, _ *KiroPayload, cb *KiroStreamCallback) error {
		hop++
		if hop == 1 {
			cb.OnText("part one", false)
			cb.OnStopReason("max_tokens")
			cb.OnComplete(10, 8192)
			return nil
		}
		cb.OnToolInput(KiroToolInput{ToolUseID: "t1", Name: "write", Fragment: `{"a":`})
		return errUpstreamTruncatedResponse
	}, 3)
	if err != nil || rec.stop != "max_tokens" {
		t.Fatalf("err %v, stop %q", err, rec.stop)
	}
	if got := strings.Join(log, ", "); got != "input t1, cut t1" {
		t.Fatalf("tool events: %s", got)
	}
}
