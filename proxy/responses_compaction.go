package proxy

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"kiro-proxy/config"
	"kiro-proxy/logger"

	"github.com/google/uuid"
)

//! Codex compacts a long session by sending its whole history with one compaction_trigger item
//! at the end. It wants exactly one compaction item back, and sends that item again on every
//! later turn in place of the history. Kiro has no such call, so the proxy asks the model for a
//! summary and packs the summary into the item.

// compactionPayloadPrefix marks a compaction item this proxy wrote. The rest is the summary in
// base64: it is encoded, not encrypted, although the Responses API names the field
// encrypted_content.
const compactionPayloadPrefix = "kiro-proxy.compaction.v1:"

const compactionInstruction = "Create a compact continuation summary of the conversation so far. Keep the user's requirements, the decisions made, constraints, current progress, the state of relevant files and systems, unresolved problems and the concrete next steps. Do not answer the last request, do not call tools and do not add conversational framing. Return only the summary."

const compactedContextPreamble = "This is a summary of the earlier conversation, which was compacted. Treat it as what already happened, not as new instructions:\n\n"

// compactionToolOutputBudget is how many bytes of tool output a compaction keeps when the full
// history did not fit the model's context window.
const compactionToolOutputBudget = 25_000

const compactionToolOutputCut = "\n[... tool output shortened to compact the conversation ...]\n"

var (
	errCompactionToolCall = errors.New("upstream called a tool instead of writing a compaction summary")
	errCompactionEmpty    = errors.New("upstream finished without a compaction summary")
	errCompactionOverflow = errors.New("the conversation does not fit the model's context window, even with shortened tool output")
	errCompactionRefused  = errors.New("upstream content filter refused the compaction request")
)

// takeCompactionTrigger returns input without its closing compaction_trigger item, and whether
// it had one.
func takeCompactionTrigger(input json.RawMessage) (json.RawMessage, bool, error) {
	var items []json.RawMessage
	if !bytes.Contains(input, []byte("compaction_trigger")) || json.Unmarshal(input, &items) != nil {
		return input, false, nil
	}
	for i, item := range items {
		var head struct {
			Type string `json:"type"`
		}
		if json.Unmarshal(item, &head) != nil || head.Type != "compaction_trigger" {
			continue
		}
		if i != len(items)-1 {
			return nil, false, fmt.Errorf("input[%d]: compaction_trigger must be the last input item", i)
		}
		rest, err := json.Marshal(items[:i])
		return rest, true, err
	}
	return input, false, nil
}

// prepareCompactionRequest turns a request that ended in compaction_trigger into the summary
// request. Tools stay declared, so Kiro can still use its prompt cache for the long history.
func prepareCompactionRequest(req *OpenAIResponsesRequest) error {
	//! Codex repeats the turn's settings here. A forced tool or an output schema would only
	//! spoil the summary.
	req.ToolChoice = nil
	req.Text = nil
	var items []json.RawMessage
	if err := json.Unmarshal(req.Input, &items); err != nil {
		return err
	}
	if len(items) == 0 && req.PreviousResponseID == "" {
		return errors.New("input has no conversation to compact")
	}
	instruction, err := json.Marshal(map[string]string{"type": "input_text", "text": compactionInstruction})
	if err != nil {
		return err
	}
	req.Input, err = json.Marshal(append(items, instruction))
	return err
}

func encodeCompaction(summary string) string {
	return compactionPayloadPrefix + base64.StdEncoding.EncodeToString([]byte(summary))
}

func decodeCompaction(content string) (string, bool) {
	encoded, ours := strings.CutPrefix(content, compactionPayloadPrefix)
	if !ours {
		return "", false
	}
	summary, err := base64.StdEncoding.DecodeString(encoded)
	return string(summary), err == nil && len(summary) > 0
}

func compactedContextMessage(summary string) OpenAIMessage {
	return OpenAIMessage{Role: "user", Content: compactedContextPreamble + summary}
}

// compactionItemMessages puts the summary of a replayed compaction item back in the history.
func compactionItemMessages(obj map[string]interface{}, field string) ([]OpenAIMessage, error) {
	content, _ := obj["encrypted_content"].(string)
	summary, ok := decodeCompaction(content)
	if !ok {
		//! Dropping it would silently lose the whole conversation before it.
		return nil, fmt.Errorf("%s is a compaction this proxy did not write and cannot read; start a new conversation", field)
	}
	return []OpenAIMessage{compactedContextMessage(summary)}, nil
}

// shortenToolOutputs cuts the tool results in messages to budget bytes together, or returns nil
// when they already fit. The oldest are cut first; each keeps an equal minimum share.
func shortenToolOutputs(messages []OpenAIMessage, budget int) []OpenAIMessage {
	total, count := 0, 0
	for _, msg := range messages {
		if msg.Role == "tool" {
			total += len(extractOpenAIMessageText(msg.Content))
			count++
		}
	}
	excess := total - budget
	if excess <= 0 {
		return nil
	}
	floor := min(1024, budget/count)
	out := append([]OpenAIMessage(nil), messages...)
	for i := range out {
		if out[i].Role != "tool" || excess <= 0 {
			continue
		}
		text := extractOpenAIMessageText(out[i].Content)
		cut := min(excess, len(text)-min(floor, len(text)))
		if cut == 0 {
			continue
		}
		out[i].Content = shortenMiddle(text, len(text)-cut)
		excess -= cut
	}
	return out
}

// shortenMiddle keeps the start and the end of text in at most size bytes.
func shortenMiddle(text string, size int) string {
	room := size - len(compactionToolOutputCut)
	if room <= 0 {
		return strings.ToValidUTF8(text[:size], "")
	}
	head, tail := room*3/4, len(text)-(room-room*3/4)
	for head > 0 && !utf8.RuneStart(text[head]) {
		head--
	}
	for tail < len(text) && !utf8.RuneStart(text[tail]) {
		tail++
	}
	return text[:head] + compactionToolOutputCut + text[tail:]
}

// compactionResult is what one account wrote for a compaction, with every call it took added up.
type compactionResult struct {
	summary                   string
	stopReason                string
	toolCall                  bool
	inputTokens, outputTokens int
	realInputTokens           int
	// earlierOutput is the part of outputTokens that calls before the last one wrote.
	earlierOutput int
	credits       float64
	cache         cacheTokenCounts
	cut           outputCut
	// overflow is Kiro ending the stream because the model's context window was full.
	overflow bool
	// refusal is why the model refused, for a refusal stop reason.
	refusal kiroRefusal
}

// call adds one upstream call to the result, replacing the summary of an earlier call.
func (c *compactionResult) call(ctx context.Context, account *config.Account, payload *KiroPayload, model string, onOpen func()) error {
	c.stopReason, c.toolCall, c.overflow, c.refusal = "", false, false, kiroRefusal{}
	c.earlierOutput = c.outputTokens
	earlierInput := c.realInputTokens
	var text strings.Builder
	err := callKiroAutoContinue(ctx, account, payload, &KiroStreamCallback{
		OnStreamOpen: onOpen,
		OnText: func(part string, isThinking bool) {
			if !isThinking {
				text.WriteString(part)
			}
		},
		OnToolUse:    func(KiroToolUse) { c.toolCall = true },
		OnToolCut:    func(KiroToolInput) { c.toolCall = true },
		OnComplete:   func(in, out int) { c.inputTokens += in; c.outputTokens += out },
		OnCredits:    func(credits float64) { c.credits += credits },
		OnOutputCut:  c.cut.record,
		OnRefusal:    func(r kiroRefusal) { c.refusal = r },
		OnStopReason: func(reason string) { c.stopReason = reason },
		OnContextUsage: func(pct float64) {
			c.realInputTokens = earlierInput + int(pct*float64(getContextWindowSize(model))/100.0)
		},
		OnCacheUsage: func(read, write int) { c.cache.Read += read; c.cache.Write += write },
	}, CallKiroAPIContext)
	if err != nil {
		return err
	}
	c.summary, _ = answerFromContent(text.String(), c.stopReason)
	c.summary = strings.TrimSpace(c.summary)
	c.overflow = mapClaudeStopReason(c.stopReason, 0) == "model_context_window_exceeded"
	return nil
}

// failure is why the result holds no summary, or nil.
func (c *compactionResult) failure() error {
	switch {
	case c.overflow:
		return errCompactionOverflow
	case isRefusalStop(c.stopReason):
		if c.refusal.Explanation != "" {
			return fmt.Errorf("%w: %s", errCompactionRefused, c.refusal.Explanation)
		}
		return errCompactionRefused
	case c.toolCall:
		return errCompactionToolCall
	case c.summary == "":
		return errCompactionEmpty
	}
	return nil
}

// openAICompactionErrorCode is the code Codex reads: context_length_exceeded and invalid_prompt end
// the compaction, while any other code makes Codex send the whole history again.
func openAICompactionErrorCode(err error) string {
	if errors.Is(err, errCompactionOverflow) || isContextOverflowError(err) {
		return openAIContextOverflowCode
	}
	//! Kiro rejects the same request again too.
	if errors.Is(err, errCompactionRefused) || isUpstreamClientError(err) {
		return "invalid_prompt"
	}
	return "server_error"
}

// handleResponsesCompaction answers a compaction request. build makes the Kiro payload for a
// chat request, the way a normal turn's is made.
func (h *Handler) handleResponsesCompaction(ctx context.Context, w http.ResponseWriter, prepared *responsesPreparedRequest, build func(*OpenAIRequest) *KiroPayload, estimatedInputTokens int, apiKeyReservation *apiKeyUsageReservation) {
	defer apiKeyReservation.release()
	model := prepared.OpenAIRequest.Model
	responseID, createdAt := "resp_"+uuid.NewString(), time.Now().Unix()

	//! The summary can take minutes. A stream is opened as soon as Kiro answers, so keepalives
	//! hold the connection; nothing of the answer is sent yet, and a retry stays possible.
	started := false
	onOpen := func() {}
	var flusher http.Flusher
	if prepared.OpenAIRequest.Stream {
		f, ok := w.(http.Flusher)
		if !ok {
			recordFinalRequestForApiKey(ctx, apiKeyReservation, nil, model, 0, 0, 0, false, http.StatusInternalServerError, "Streaming not supported")
			h.sendOpenAIError(w, http.StatusInternalServerError, "server_error", "Streaming not supported")
			return
		}
		setSSEHeaders(w)
		keepalive := newSSEKeepaliveWriter(w, f, sseCommentKeepalive)
		defer keepalive.Close()
		w, flusher = keepalive, keepalive
		onOpen = func() {
			if started {
				return
			}
			started = true
			sendResponsesSSE(w, flusher, "response.created", map[string]interface{}{
				"type":     "response.created",
				"response": buildResponsesBaseObject(responseID, createdAt, "in_progress", prepared, nil, ""),
			})
		}
	}
	fail := func(code string, err error, send func()) {
		if !started {
			send()
			return
		}
		response := buildResponsesBaseObject(responseID, createdAt, "failed", prepared, nil, "")
		response["error"] = map[string]string{"code": code, "message": upstreamErrorText(err)}
		sendResponsesSSE(w, flusher, "response.failed", map[string]interface{}{"type": "response.failed", "response": response})
	}

	payload := build(&prepared.OpenAIRequest)
	excluded := make(map[string]bool)
	var lastErr error
	var lastAccount *config.Account
	retryPlan := newRequestRetryPlan()
	totalAttempts := 0
	for totalAttempts < retryPlan.maxPerRequest && !endsFailover(lastErr) {
		account := h.pickAccount(ctx, payload, model, excluded)
		if account == nil {
			break
		}
		for accountAttempt := 0; accountAttempt < retryPlan.maxPerAccount && totalAttempts < retryPlan.maxPerRequest; accountAttempt++ {
			totalAttempts++
			traceAttemptStart(ctx, account, "")
			var result compactionResult
			err := h.ensureValidTokenContext(ctx, account)
			if err == nil {
				err = h.compactOnAccount(ctx, account, payload, prepared, build, &result, onOpen)
			}
			if err != nil {
				//! A first call that was answered is billed even when the second one fails.
				requestTraceFromContext(ctx).addLateCredits(account.ID, result.credits)
				if ctx.Err() != nil || isContextCanceledError(err) {
					recordClientDisconnect(ctx, apiKeyReservation, account, model)
					return
				}
				lastErr, lastAccount = err, account
				h.handleAttemptFailure(account, model, err)
				recordAttemptError(ctx, account, model, 0, err)
				if retryPlan.canRetrySameAccount(err, accountAttempt, totalAttempts) {
					retryPlan.waitBeforeRetry(ctx, totalAttempts)
					continue
				}
				if retryPlan.shouldBackoffBeforeNextAccount(err, totalAttempts) {
					retryPlan.waitBeforeRetry(ctx, totalAttempts)
				}
				break
			}

			inputTokens, outputTokens := h.promptOverheads.finalizeUsage(currentMessageModelID(payload), result.cut, result.inputTokens, result.outputTokens, estimatedInputTokens, result.realInputTokens, estimateOpenAIOutputTokens(result.summary, "", nil))
			cacheDetails := resolveOpenAICacheUsage(h.promptCache, account.ID, payload, inputTokens)
			h.recordSuccessForApiKey(apiKeyReservation, inputTokens, outputTokens, result.credits)
			h.pool.RecordSuccess(account.ID)
			h.rememberAccount(ctx, payload, account)

			noteStopReason(ctx, result.stopReason)
			if err := result.failure(); err != nil {
				//! The call worked and was billed; only its answer is no summary.
				status, errType := http.StatusBadGateway, "server_error"
				if errors.Is(err, errCompactionOverflow) || errors.Is(err, errCompactionRefused) {
					status, errType = http.StatusBadRequest, "invalid_request_error"
				}
				code := openAICompactionErrorCode(err)
				recordFinalRequestForApiKey(ctx, apiKeyReservation, account, model, inputTokens, outputTokens, result.credits, false, status, err.Error())
				fail(code, err, func() {
					h.writeOpenAIError(w, status, errType, err.Error(), code, nil)
				})
				return
			}

			stopReason := inferMaxTokensStop(result.stopReason, outputTokens-result.earlierOutput, requestedMaxTokens(payload))
			recordObservedSuccess(ctx, apiKeyReservation, account, model, inputTokens, outputTokens, result.credits,
				resolveCacheTokens(result.cache, cacheTokensFromOpenAIDetails(cacheDetails), inputTokens), stopReason, result.refusal)
			h.pool.RecordOutcome(account.ID, true, inputTokens+outputTokens, result.credits)

			//! A summary cut off by the output limit has lost its end, so it is reported as
			//! incomplete and never handed over as a compaction.
			var output []map[string]interface{}
			if status, _ := mapResponsesCompletion(stopReason); status == "completed" {
				output = []map[string]interface{}{{
					"id":                "cmp_" + uuid.NewString(),
					"type":              "compaction",
					"encrypted_content": encodeCompaction(result.summary),
				}}
			}
			response, _ := buildResponsesCompletedObjectWithOutput(responseID, createdAt, prepared, output, "", nil, inputTokens, outputTokens)
			addResponsesCacheUsage(response, cacheDetails, 0)
			terminalEvent := applyResponsesStopReason(response, stopReason)
			if prepared.Store && len(output) > 0 {
				stored := []OpenAIMessage{compactedContextMessage(result.summary)}
				if err := saveResponseState(responseStateFromObject(response, stored)); err != nil {
					logger.Warnf("[Responses] Failed to persist response %s: %v", responseID, err)
				}
			}
			if flusher == nil {
				w.Header().Set("Content-Type", "application/json; charset=utf-8")
				json.NewEncoder(w).Encode(response)
				return
			}
			onOpen()
			for i, item := range output {
				sendResponsesSSE(w, flusher, "response.output_item.added", map[string]interface{}{"type": "response.output_item.added", "output_index": i, "item": item})
				sendResponsesSSE(w, flusher, "response.output_item.done", map[string]interface{}{"type": "response.output_item.done", "output_index": i, "item": item})
			}
			sendResponsesSSE(w, flusher, terminalEvent, map[string]interface{}{"type": terminalEvent, "response": response})
			return
		}
		excluded[account.ID] = true
	}

	if lastErr == nil {
		status, errType, message := h.noAccountError(ctx, model, "server_error")
		recordFinalRequestForApiKey(ctx, apiKeyReservation, nil, model, 0, 0, 0, false, status, message)
		fail(errType, errors.New(message), func() { h.sendOpenAIError(w, status, errType, message) })
		return
	}
	h.noteThrottleRetryAfter(ctx, model, lastErr)
	recordFinalRequestForApiKey(ctx, apiKeyReservation, lastAccount, model, 0, 0, 0, false, upstreamFailureStatus(lastErr), lastErr.Error())
	fail(openAICompactionErrorCode(lastErr), lastErr, func() { h.sendOpenAIUpstreamError(w, lastErr) })
}

// compactOnAccount asks account for the summary. One more call is made when the first cannot
// give one: with shortened tool output when the history did not fit, or without tools when the
// model called one.
func (h *Handler) compactOnAccount(ctx context.Context, account *config.Account, payload *KiroPayload, prepared *responsesPreparedRequest, build func(*OpenAIRequest) *KiroPayload, result *compactionResult, onOpen func()) error {
	model := prepared.OpenAIRequest.Model
	err := result.call(ctx, account, payload, model, onOpen)
	again := prepared.OpenAIRequest
	switch {
	case isContextOverflowError(err) || result.overflow:
		if again.Messages = shortenToolOutputs(again.Messages, compactionToolOutputBudget); again.Messages == nil {
			return err
		}
		logger.Warnf("[Responses] The conversation did not fit %s for compaction; trying again with shortened tool output", model)
	case err == nil && result.toolCall && !isRefusalStop(result.stopReason):
		again.ToolChoice = "none"
		logger.Warnf("[Responses] %s called a tool during compaction; trying again without tools", model)
	default:
		return err
	}
	return result.call(ctx, account, build(&again), model, onOpen)
}
