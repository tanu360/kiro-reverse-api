package proxy

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"strings"
	"time"

	"kiro-proxy/config"
	"kiro-proxy/logger"

	"github.com/google/uuid"
)

func (h *Handler) handleOpenAIResponses(w http.ResponseWriter, r *http.Request) {
	apiKeyID := apiKeyIDFromContext(r.Context())
	apiKeyValue := apiKeyValueFromContext(r.Context())
	if refuseMethod(w, r, errorShapeOpenAI, http.MethodPost) {
		return
	}

	body, err := io.ReadAll(r.Body)
	if err != nil {
		recordFinalRequestWithAPIKey(r.Context(), apiKeyID, apiKeyValue, nil, "", 0, 0, 0, false, http.StatusBadRequest, "Failed to read request body")
		h.sendOpenAIError(w, http.StatusBadRequest, "invalid_request_error", "Failed to read request body")
		return
	}
	body = inlineRemoteImages(r.Context(), body)

	var req OpenAIResponsesRequest
	if err := json.Unmarshal(body, &req); err != nil {
		recordFinalRequestWithAPIKey(r.Context(), apiKeyID, apiKeyValue, nil, "", 0, 0, 0, false, http.StatusBadRequest, clientJSONError(err, body))
		h.sendOpenAIError(w, http.StatusBadRequest, "invalid_request_error", clientJSONError(err, body))
		return
	}
	noteResponseModel(r.Context(), req.Model)

	input, compacting, err := takeCompactionTrigger(req.Input)
	if err == nil && compacting {
		req.Input = input
		err = prepareCompactionRequest(&req)
	}
	if err != nil {
		recordFinalRequestWithAPIKey(r.Context(), apiKeyID, apiKeyValue, nil, requestLogModel(req.Model), 0, 0, 0, false, http.StatusBadRequest, err.Error())
		h.sendOpenAIError(w, http.StatusBadRequest, "invalid_request_error", err.Error())
		return
	}

	var previousMessages []OpenAIMessage
	if req.PreviousResponseID != "" {
		state, err := loadResponseState(req.PreviousResponseID)
		if errors.Is(err, sql.ErrNoRows) {
			recordFinalRequestWithAPIKey(r.Context(), apiKeyID, apiKeyValue, nil, requestLogModel(req.Model), 0, 0, 0, false, http.StatusBadRequest, "previous_response_id not found")
			h.sendOpenAIError(w, http.StatusBadRequest, "invalid_request_error", "previous_response_id not found")
			return
		}
		if err != nil {
			recordFinalRequestWithAPIKey(r.Context(), apiKeyID, apiKeyValue, nil, requestLogModel(req.Model), 0, 0, 0, false, http.StatusInternalServerError, err.Error())
			h.sendOpenAIError(w, http.StatusInternalServerError, "server_error", err.Error())
			return
		}
		previousMessages = state.Messages
	}

	prepared, msg := prepareResponsesRequest(&req, previousMessages)
	if msg != "" {
		recordFinalRequestWithAPIKey(r.Context(), apiKeyID, apiKeyValue, nil, requestLogModel(req.Model), 0, 0, 0, false, http.StatusBadRequest, msg)
		h.sendOpenAIError(w, http.StatusBadRequest, "invalid_request_error", msg)
		return
	}

	thinkingCfg := config.GetThinkingConfig()
	actualModel, thinking := ParseModelAndThinking(prepared.OpenAIRequest.Model, thinkingCfg.Suffix)
	prepared.OpenAIRequest.Model = actualModel
	if msg := apiKeyModelRefusal(r.Context(), actualModel); msg != "" {
		recordFinalRequestWithAPIKey(r.Context(), apiKeyID, apiKeyValue, nil, actualModel, 0, 0, 0, false, http.StatusForbidden, msg)
		h.sendOpenAIError(w, http.StatusForbidden, "permission_error", msg)
		return
	}
	thinking = resolveThinkingWithEffort(thinking, prepared.OpenAIRequest.ReasoningEffort)
	estimatedInputTokens := estimateOpenAIRequestInputTokens(&prepared.OpenAIRequest, thinking)
	buildPayload := func(chat *OpenAIRequest) *KiroPayload {
		payload := OpenAIToKiro(chat, thinking)
		h.applyReasoningEffort(payload, chat.Model, chat.ReasoningEffort)
		noteRequestEffort(r.Context(), chat.ReasoningEffort, payload)
		h.applyThinkingInstruction(payload)
		return payload
	}
	apiKeyReservation, err := reserveApiKeyUsage(apiKeyID, apiKeyValue, tokenBudget(estimatedInputTokens))
	if err != nil {
		recordFinalRequestWithAPIKey(r.Context(), apiKeyID, apiKeyValue, nil, prepared.OpenAIRequest.Model, 0, 0, 0, false, http.StatusTooManyRequests, err.Error())
		markNoRetryForKeyLimit(w, err)
		h.sendOpenAIError(w, http.StatusTooManyRequests, "rate_limit_error", err.Error())
		return
	}

	if compacting {
		h.handleResponsesCompaction(r.Context(), w, prepared, buildPayload, estimatedInputTokens, apiKeyReservation)
		return
	}
	answer := func(ctx context.Context, w http.ResponseWriter, model string) {
		prepared.OpenAIRequest.Model = model
		kiroPayload := buildPayload(&prepared.OpenAIRequest)
		attachStructuredOutput(kiroPayload, prepared.StructuredOutput, prepared.OpenAIRequest.Stream)
		if prepared.OpenAIRequest.Stream {
			h.handleOpenAIResponsesStream(ctx, w, kiroPayload, prepared, thinking, estimatedInputTokens, apiKeyReservation)
			return
		}
		h.handleOpenAIResponsesNonStream(ctx, w, kiroPayload, prepared, thinking, estimatedInputTokens, apiKeyReservation)
	}
	answer(withRefusalFallback(r.Context(), actualModel, estimatedInputTokens, func(w http.ResponseWriter, model string) { answer(r.Context(), w, model) }), w, actualModel)
}

func (h *Handler) apiGetOpenAIResponse(w http.ResponseWriter, _ *http.Request, id string) {
	state, err := loadResponseState(id)
	if errors.Is(err, sql.ErrNoRows) {
		h.sendOpenAIError(w, http.StatusNotFound, "not_found_error", "response not found")
		return
	}
	if err != nil {
		h.sendOpenAIError(w, http.StatusInternalServerError, "server_error", err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	json.NewEncoder(w).Encode(state.Response)
}

func (h *Handler) apiDeleteOpenAIResponse(w http.ResponseWriter, _ *http.Request, id string) {
	deleted, err := deleteResponseState(id)
	if err != nil {
		h.sendOpenAIError(w, http.StatusInternalServerError, "server_error", err.Error())
		return
	}
	if !deleted {
		h.sendOpenAIError(w, http.StatusNotFound, "not_found_error", "response not found")
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"id":      id,
		"object":  "response.deleted",
		"deleted": true,
	})
}

func (h *Handler) handleOpenAIResponsesNonStream(ctx context.Context, w http.ResponseWriter, payload *KiroPayload, prepared *responsesPreparedRequest, thinking bool, estimatedInputTokens int, apiKeyReservation *apiKeyUsageReservation) {
	model := prepared.OpenAIRequest.Model
	excluded := make(map[string]bool)
	var lastErr error
	var lastAccount *config.Account
	defer apiKeyReservation.release()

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
			if err := h.ensureValidTokenContext(ctx, account); err != nil {
				if ctx.Err() != nil {
					recordClientDisconnect(ctx, apiKeyReservation, account, model)
					return
				}
				lastErr = err
				lastAccount = account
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

			var content string
			var reasoningContent string
			var toolUses []KiroToolUse
			var inputTokens, outputTokens int
			var credits float64
			var upstreamCache cacheTokenCounts
			var realInputTokens int
			var cut outputCut
			var upstreamStopReason string
			var refusal kiroRefusal
			var openTool openToolCall

			callback := &KiroStreamCallback{
				OnText: func(text string, isThinking bool) {
					if isThinking {
						reasoningContent += text
					} else {
						content += text
					}
				},
				OnToolUse:  func(tu KiroToolUse) { toolUses = append(toolUses, tu) },
				OnToolCut:  func(call KiroToolInput) { openTool.cutShort(call) },
				OnComplete: func(inTok, outTok int) { inputTokens = inTok; outputTokens = outTok },
				OnCredits:  func(c float64) { credits = c },
				OnContextUsage: func(pct float64) {
					realInputTokens = int(pct * float64(getContextWindowSize(model)) / 100.0)
				},
				OnOutputCut: cut.record,
				OnStopReason: func(reason string) {
					upstreamStopReason = reason
				},
				OnRefusal: func(r kiroRefusal) { refusal = r },
				OnCacheUsage: func(read, write int) {
					upstreamCache = cacheTokenCounts{Read: read, Write: write}
				},
			}
			var searches hostedSearchTally
			// searchAt holds where in content each search started: the text before it is its own message.
			var searchAt []int
			callback.hostedSearch = h.searchHooks(&searches, payload, model, estimatedInputTokens, func(search *hostedWebSearch) {
				if !search.done {
					searchAt = append(searchAt, len(content))
				}
			})

			err := callKiroAutoContinue(ctx, account, payload, callback, callKiroWithHostedSearch)
			if err != nil {
				if isContextCanceledError(err) {
					recordClientDisconnect(ctx, apiKeyReservation, account, model)
					return
				}
				lastErr = err
				lastAccount = account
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

			if h.refusalFallback(ctx, w, account, upstreamStopReason, refusal, credits) {
				return
			}
			finalContent, extractedReasoning := answerFromContent(content, upstreamStopReason)
			if thinking && reasoningContent == "" && extractedReasoning != "" {
				reasoningContent = extractedReasoning
			} else if !thinking {
				reasoningContent = ""
			}
			estimatedOutputTokens := estimateOpenAIOutputTokens(finalContent, reasoningContent, toolUses) + openTool.cutOutput
			inputTokens, outputTokens = h.promptOverheads.finalizeUsage(currentMessageModelID(payload), cut, inputTokens, outputTokens, searches.promptEstimate(estimatedInputTokens), realInputTokens, estimatedOutputTokens)
			inputTokens, outputTokens = searches.total(inputTokens, outputTokens)

			cacheDetails := resolveOpenAICacheUsage(h.promptCache, account.ID, payload, inputTokens)
			h.recordSuccessForApiKey(apiKeyReservation, inputTokens, outputTokens, credits)
			recordObservedSuccess(ctx, apiKeyReservation, account, model, inputTokens, outputTokens, credits,
				resolveCacheTokens(upstreamCache, cacheTokensFromOpenAIDetails(cacheDetails), inputTokens), upstreamStopReason, refusal)
			h.pool.RecordSuccess(account.ID)
			h.rememberAccount(ctx, payload, account)
			h.pool.RecordOutcome(account.ID, true, inputTokens+outputTokens, credits)

			refused := isRefusalStop(upstreamStopReason)
			if refused {
				toolUses = nil
			}
			var response map[string]interface{}
			var storedMessages []OpenAIMessage
			if len(searches.searches) > 0 {
				said := make([]string, len(searchAt))
				from := 0
				for i, at := range searchAt {
					said[i], from = content[from:at], at
				}
				output := buildResponsesSearchOutput(prepared, reasoningContent, said, content[from:], upstreamStopReason, searches.searches, prepared.SearchSources, toolUses)
				response, storedMessages = buildResponsesCompletedObjectWithOutput("resp_"+uuid.NewString(), time.Now().Unix(), prepared, output, finalContent, toolUses, inputTokens, outputTokens)
			} else {
				response, storedMessages = buildResponsesCompletedObject(prepared, finalContent, reasoningContent, toolUses, inputTokens, outputTokens)
			}
			addResponsesCacheUsage(response, cacheDetails, reasoningTokenCount(reasoningContent, outputTokens))
			if len(toolUses) == 0 {
				upstreamStopReason = inferMaxTokensStop(upstreamStopReason, outputTokens, requestedMaxTokens(payload))
			}
			applyResponsesStopReason(response, upstreamStopReason)
			if refused && refusal.Explanation != "" {
				response["output"] = append(response["output"].([]map[string]interface{}), responsesRefusalItem(refusal.Explanation))
			}
			storedMessages = withoutEmptyRefusalAnswer(response, storedMessages, upstreamStopReason, finalContent, toolUses)
			if prepared.Store {
				if err := saveResponseState(responseStateFromObject(response, storedMessages)); err != nil {
					logger.Warnf("[Responses] Failed to persist response %s: %v", responseIDFromObject(response), err)
				}
			}

			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			json.NewEncoder(w).Encode(response)
			return
		}
		excluded[account.ID] = true
	}

	if lastErr == nil {
		status, errType, message := h.noAccountError(ctx, model, "server_error")
		recordFinalRequestForApiKey(ctx, apiKeyReservation, nil, model, 0, 0, 0, false, status, message)
		h.sendOpenAIError(w, status, errType, message)
		return
	}
	recordFinalRequestForApiKey(ctx, apiKeyReservation, lastAccount, model, 0, 0, 0, false, upstreamFailureStatus(lastErr), lastErr.Error())
	h.noteThrottleRetryAfter(ctx, model, lastErr)
	h.sendOpenAIUpstreamError(w, lastErr)
}

func (h *Handler) handleOpenAIResponsesStream(ctx context.Context, w http.ResponseWriter, payload *KiroPayload, prepared *responsesPreparedRequest, thinking bool, estimatedInputTokens int, apiKeyReservation *apiKeyUsageReservation) {
	model := prepared.OpenAIRequest.Model
	setSSEHeaders(w)
	defer apiKeyReservation.release()

	flusher, ok := w.(http.Flusher)
	if !ok {
		recordFinalRequestForApiKey(ctx, apiKeyReservation, nil, model, 0, 0, 0, false, http.StatusInternalServerError, "Streaming not supported")
		h.sendOpenAIError(w, http.StatusInternalServerError, "server_error", "Streaming not supported")
		return
	}
	keepalive := newSSEKeepaliveWriter(w, flusher, sseCommentKeepalive)
	defer keepalive.Close()
	w, flusher = keepalive, keepalive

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
			if err := h.ensureValidTokenContext(ctx, account); err != nil {
				if ctx.Err() != nil {
					recordClientDisconnect(ctx, apiKeyReservation, account, model)
					return
				}
				lastErr = err
				lastAccount = account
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

			var contentBuilder strings.Builder
			var reasoningBuilder strings.Builder
			var splitter thinkingTagSplitter
			var thinkingSource thinkingStreamSource
			sawVisibleText := false
			sawReasoningText := false
			var toolUses []KiroToolUse
			var inputTokens, outputTokens int
			var credits float64
			var upstreamCache cacheTokenCounts
			var realInputTokens int
			var cut outputCut
			var upstreamStopReason string
			var refusal kiroRefusal
			responseID := "resp_" + uuid.NewString()
			createdAt := time.Now().Unix()
			started := false
			messageItemID := "msg_" + uuid.NewString()
			messageAdded := false
			messageDone := false
			messageOutputIndex := -1
			var messageText strings.Builder
			reasoningItemID := "rs_" + uuid.NewString()
			reasoningAdded := false
			reasoningDone := false
			reasoningOutputIndex := -1
			var reasoningText strings.Builder
			nextOutputIndex := 0
			var outputItems []map[string]interface{}
			var searches hostedSearchTally
			searchOutputIndex := make(map[*hostedWebSearch]int)
			// afterSearch is set while the message after a web_search_call has not started.
			afterSearch := false
			reserveOutputItem := func(index int, item map[string]interface{}) {
				for len(outputItems) <= index {
					outputItems = append(outputItems, nil)
				}
				outputItems[index] = item
			}

			ensureStarted := func() {
				if started {
					return
				}
				sendResponsesSSE(w, flusher, "response.created", map[string]interface{}{
					"type":     "response.created",
					"response": buildResponsesBaseObject(responseID, createdAt, "in_progress", prepared, nil, ""),
				})
				started = true
			}
			//! The reasoning item must be announced before its deltas; clients ignore
			//! summary deltas for an item they never saw in response.output_item.added.
			ensureReasoningAdded := func() {
				ensureStarted()
				if reasoningAdded && !reasoningDone {
					return
				}
				if reasoningDone {
					//! The previous reasoning item was closed by a tool call; later reasoning gets its own item.
					reasoningItemID = "rs_" + uuid.NewString()
					reasoningText.Reset()
					reasoningDone = false
				}
				reasoningOutputIndex = nextOutputIndex
				nextOutputIndex++
				reserveOutputItem(reasoningOutputIndex, buildResponsesReasoningOutputItemWithID(reasoningItemID, ""))
				sendResponsesSSE(w, flusher, "response.output_item.added", map[string]interface{}{
					"type":         "response.output_item.added",
					"output_index": reasoningOutputIndex,
					"item": map[string]interface{}{
						"id":      reasoningItemID,
						"type":    "reasoning",
						"status":  "in_progress",
						"summary": []interface{}{},
						"content": []interface{}{},
					},
				})
				sendResponsesSSE(w, flusher, "response.reasoning_summary_part.added", map[string]interface{}{
					"type":          "response.reasoning_summary_part.added",
					"item_id":       reasoningItemID,
					"output_index":  reasoningOutputIndex,
					"summary_index": 0,
					"part":          map[string]interface{}{"type": "summary_text", "text": ""},
				})
				reasoningAdded = true
			}
			finishReasoning := func() {
				if !reasoningAdded || reasoningDone {
					return
				}
				reasoningDone = true
				reasoning := reasoningText.String()
				reserveOutputItem(reasoningOutputIndex, buildResponsesReasoningOutputItemWithID(reasoningItemID, reasoning))
				sendResponsesSSE(w, flusher, "response.reasoning_summary_text.done", map[string]interface{}{
					"type":          "response.reasoning_summary_text.done",
					"item_id":       reasoningItemID,
					"output_index":  reasoningOutputIndex,
					"summary_index": 0,
					"text":          reasoning,
				})
				sendResponsesSSE(w, flusher, "response.reasoning_summary_part.done", map[string]interface{}{
					"type":          "response.reasoning_summary_part.done",
					"item_id":       reasoningItemID,
					"output_index":  reasoningOutputIndex,
					"summary_index": 0,
					"part":          map[string]interface{}{"type": "summary_text", "text": reasoning},
				})
				sendResponsesSSE(w, flusher, "response.output_item.done", map[string]interface{}{
					"type":         "response.output_item.done",
					"output_index": reasoningOutputIndex,
					"item":         outputItems[reasoningOutputIndex],
				})
			}
			ensureMessageAdded := func() {
				ensureStarted()
				if messageAdded && !messageDone {
					return
				}
				if messageDone {
					//! Text after a tool call cannot reopen a closed item; it starts a new message.
					messageItemID = "msg_" + uuid.NewString()
					messageText.Reset()
					messageDone = false
				}
				messageOutputIndex = nextOutputIndex
				nextOutputIndex++
				reserveOutputItem(messageOutputIndex, buildResponsesMessageOutputItem(messageItemID, ""))
				sendResponsesSSE(w, flusher, "response.output_item.added", map[string]interface{}{
					"type":         "response.output_item.added",
					"output_index": messageOutputIndex,
					"item": map[string]interface{}{
						"id":      messageItemID,
						"type":    "message",
						"status":  "in_progress",
						"role":    "assistant",
						"content": []interface{}{},
					},
				})
				sendResponsesSSE(w, flusher, "response.content_part.added", map[string]interface{}{
					"type":          "response.content_part.added",
					"item_id":       messageItemID,
					"output_index":  messageOutputIndex,
					"content_index": 0,
					"part":          map[string]interface{}{"type": "output_text", "text": "", "annotations": []interface{}{}},
				})
				messageAdded = true
			}

			finishMessage := func() {
				if !messageAdded || messageDone {
					return
				}
				messageDone = true
				text := messageText.String()
				annotations := responsesURLAnnotations(searchCitations(text, searches.searches))
				for i, annotation := range annotations {
					sendResponsesSSE(w, flusher, "response.output_text.annotation.added", map[string]interface{}{
						"type":             "response.output_text.annotation.added",
						"item_id":          messageItemID,
						"output_index":     messageOutputIndex,
						"content_index":    0,
						"annotation_index": i,
						"annotation":       annotation,
					})
				}
				reserveOutputItem(messageOutputIndex, buildResponsesMessageItemWithAnnotations(messageItemID, text, annotations))
				sendResponsesSSE(w, flusher, "response.output_text.done", map[string]interface{}{
					"type":          "response.output_text.done",
					"item_id":       messageItemID,
					"output_index":  messageOutputIndex,
					"content_index": 0,
					"text":          text,
				})
				sendResponsesSSE(w, flusher, "response.content_part.done", map[string]interface{}{
					"type":          "response.content_part.done",
					"item_id":       messageItemID,
					"output_index":  messageOutputIndex,
					"content_index": 0,
					"part":          map[string]interface{}{"type": "output_text", "text": text, "annotations": annotations},
				})
				sendResponsesSSE(w, flusher, "response.output_item.done", map[string]interface{}{
					"type":         "response.output_item.done",
					"output_index": messageOutputIndex,
					"item":         outputItems[messageOutputIndex],
				})
			}
			//! Trim the newline the model leaves after <thinking> so clients do not render a
			//! blank line above every reasoning block. Builder and deltas stay in sync.
			emitReasoningDelta := func(text string) {
				if !sawReasoningText {
					text = strings.TrimLeft(text, " \t\r\n")
					if text == "" {
						return
					}
					sawReasoningText = true
				}
				reasoningBuilder.WriteString(text)
				//! Only one item is open at a time; text before this reasoning is closed first.
				finishMessage()
				ensureReasoningAdded()
				reasoningText.WriteString(text)
				sendResponsesSSE(w, flusher, "response.reasoning_summary_text.delta", map[string]interface{}{
					"type":          "response.reasoning_summary_text.delta",
					"item_id":       reasoningItemID,
					"output_index":  reasoningOutputIndex,
					"summary_index": 0,
					"delta":         text,
				})
			}
			//! response.output_text.done is authoritative for clients, so the final text must
			//! equal the concatenated deltas. Leading whitespace left behind by a stripped
			//! thinking block is dropped here, before it is ever streamed or buffered.
			emitTextDelta := func(text string) {
				if !sawVisibleText {
					text = strings.TrimLeft(text, " \t\r\n")
					if text == "" {
						return
					}
					sawVisibleText = true
				}
				contentBuilder.WriteString(text)
				if afterSearch {
					//! The message after a web_search_call is an item of its own; the blank line
					//! that parts the search rounds in one text does not start it.
					if text = strings.TrimLeft(text, " \t\r\n"); text == "" {
						return
					}
					afterSearch = false
				}
				finishReasoning()
				ensureMessageAdded()
				messageText.WriteString(text)
				sendResponsesSSE(w, flusher, "response.output_text.delta", map[string]interface{}{
					"type":          "response.output_text.delta",
					"item_id":       messageItemID,
					"output_index":  messageOutputIndex,
					"content_index": 0,
					"delta":         text,
				})
			}
			//! Thinking recovered from inline tags is dropped when the caller did not ask for
			//! it, and yields to a native reasoning stream if the upstream provides both.
			emitTagThinking := func(text string) {
				if !thinking || !allowTagSource(&thinkingSource) {
					return
				}
				emitReasoningDelta(text)
			}

			var openTool openToolCall
			// cutItem is set once the reply shows a call the model could not finish.
			var cutItem bool
			var customInput customToolInput
			// toolItem is the call's item as output_item.added announced it, nil between calls.
			var toolItem map[string]interface{}
			var toolOutputIndex int
			openToolItem := func(item map[string]interface{}) {
				ensureStarted()
				//! Items stream one at a time: reasoning and text that precede the call are
				//! closed before it, so clients record them in the order the model wrote them.
				splitter.Flush(emitTextDelta, emitTagThinking)
				finishReasoning()
				finishMessage()
				toolOutputIndex = nextOutputIndex
				nextOutputIndex++
				toolItem = maps.Clone(item)
				toolItem["status"] = "in_progress"
				if field, _ := responsesToolInputField(item); field != "" {
					toolItem[field] = ""
				}
				reserveOutputItem(toolOutputIndex, toolItem)
				sendResponsesSSE(w, flusher, "response.output_item.added", map[string]interface{}{
					"type":         "response.output_item.added",
					"output_index": toolOutputIndex,
					"item":         toolItem,
				})
			}
			sendToolDelta := func(delta string) {
				if delta == "" {
					return
				}
				_, event := responsesToolInputField(toolItem)
				sendResponsesSSE(w, flusher, event+".delta", map[string]interface{}{"type": event + ".delta", "item_id": toolItem["id"], "output_index": toolOutputIndex, "delta": delta})
			}
			sendToolInput := func(input KiroToolInput) {
				openTool.begin(input)
				if toolItem == nil {
					item := buildPreparedResponsesToolOutputItem(prepared, KiroToolUse{ToolUseID: input.ToolUseID, Name: input.Name})
					if field, _ := responsesToolInputField(item); field == "" {
						return
					}
					openToolItem(item)
				}
				if toolItem["type"] == "custom_tool_call" {
					sendToolDelta(customInput.push(input.Fragment))
					return
				}
				sendToolDelta(input.Fragment)
			}
			closeToolItem := func(item map[string]interface{}) {
				reserveOutputItem(toolOutputIndex, item)
				sendResponsesSSE(w, flusher, "response.output_item.done", map[string]interface{}{
					"type":         "response.output_item.done",
					"output_index": toolOutputIndex,
					"item":         item,
				})
				openTool.end()
				toolItem = nil
				customInput = customToolInput{}
			}

			callback := &KiroStreamCallback{
				OnText: func(text string, isThinking bool) {
					if text == "" {
						return
					}
					if isThinking {
						if !thinking || !allowReasoningSource(&thinkingSource) {
							return
						}
						emitReasoningDelta(text)
						return
					}
					splitter.Push(text, emitTextDelta, emitTagThinking)
				},
				OnToolInput: sendToolInput,
				OnToolUse: func(tu KiroToolUse) {
					toolUses = append(toolUses, tu)
					item := buildPreparedResponsesToolOutputItem(prepared, tu)
					if toolItem == nil {
						openToolItem(item)
					}
					field, event := responsesToolInputField(item)
					if field != "" {
						//! What streamed is what the client has, so the finished item repeats it byte for byte.
						if field == "input" {
							sendToolDelta(customInput.finish(item[field].(string)))
							item[field] = customInput.text.String()
						} else if openTool.id == "" {
							sendToolDelta(item[field].(string))
						} else {
							item[field] = openTool.text.String()
						}
						item["id"] = toolItem["id"]
						sendResponsesSSE(w, flusher, event+".done", map[string]interface{}{"type": event + ".done", "item_id": item["id"], "output_index": toolOutputIndex, field: item[field]})
					}
					closeToolItem(item)
				},
				OnToolCut: func(call KiroToolInput) {
					if !openTool.cutShort(call) || toolItem == nil {
						return
					}
					cutItem = true
					item := maps.Clone(toolItem)
					item["status"] = "incomplete"
					if field, _ := responsesToolInputField(item); field == "input" {
						item[field] = customInput.text.String()
					} else {
						item[field] = openTool.text.String()
					}
					closeToolItem(item)
				},
				OnComplete: func(inTok, outTok int) { inputTokens = inTok; outputTokens = outTok },
				OnCredits:  func(c float64) { credits = c },
				OnContextUsage: func(pct float64) {
					realInputTokens = int(pct * float64(getContextWindowSize(model)) / 100.0)
				},
				OnOutputCut: cut.record,
				OnStopReason: func(reason string) {
					upstreamStopReason = reason
				},
				OnRefusal: func(r kiroRefusal) { refusal = r },
				OnCacheUsage: func(read, write int) {
					upstreamCache = cacheTokenCounts{Read: read, Write: write}
				},
			}
			callback.hostedSearch = h.searchHooks(&searches, payload, model, estimatedInputTokens, func(search *hostedWebSearch) {
				item := webSearchCallItem(search, prepared.SearchSources)
				if search.done {
					outputIndex := searchOutputIndex[search]
					reserveOutputItem(outputIndex, item)
					if search.err == nil {
						sendResponsesSSE(w, flusher, "response.web_search_call.completed", map[string]interface{}{"type": "response.web_search_call.completed", "item_id": search.id, "output_index": outputIndex})
					}
					sendResponsesSSE(w, flusher, "response.output_item.done", map[string]interface{}{"type": "response.output_item.done", "output_index": outputIndex, "item": item})
					return
				}
				ensureStarted()
				//! As with a tool call: what the model wrote before the search closes first.
				splitter.Flush(emitTextDelta, emitTagThinking)
				finishReasoning()
				finishMessage()
				outputIndex := nextOutputIndex
				nextOutputIndex++
				searchOutputIndex[search] = outputIndex
				reserveOutputItem(outputIndex, item)
				sendResponsesSSE(w, flusher, "response.output_item.added", map[string]interface{}{"type": "response.output_item.added", "output_index": outputIndex, "item": item})
				sendResponsesSSE(w, flusher, "response.web_search_call.in_progress", map[string]interface{}{"type": "response.web_search_call.in_progress", "item_id": search.id, "output_index": outputIndex})
				sendResponsesSSE(w, flusher, "response.web_search_call.searching", map[string]interface{}{"type": "response.web_search_call.searching", "item_id": search.id, "output_index": outputIndex})
				afterSearch = true
			})

			err := callKiroAutoContinue(ctx, account, payload, callback, callKiroWithHostedSearch)
			if err != nil {
				if isContextCanceledError(err) {
					recordClientDisconnect(ctx, apiKeyReservation, account, model)
					return
				}
				lastErr = err
				lastAccount = account
				h.handleAttemptFailure(account, model, err)
				recordAttemptError(ctx, account, model, 0, err)
				if !started {
					if retryPlan.canRetrySameAccount(err, accountAttempt, totalAttempts) {
						retryPlan.waitBeforeRetry(ctx, totalAttempts)
						continue
					}
					if retryPlan.shouldBackoffBeforeNextAccount(err, totalAttempts) {
						retryPlan.waitBeforeRetry(ctx, totalAttempts)
					}
					break
				}
				//! The client already holds part of the answer; hand over the held-back tail before the failure.
				splitter.Flush(emitTextDelta, emitTagThinking)
				sendResponsesSSE(w, flusher, "response.failed", map[string]interface{}{
					"type": "response.failed",
					"response": map[string]interface{}{
						"id":     responseID,
						"object": "response",
						"status": "failed",
						"error":  map[string]string{"message": upstreamErrorText(err)},
					},
				})
				recordFinalRequestForApiKey(ctx, apiKeyReservation, account, model, 0, 0, 0, false, http.StatusInternalServerError, err.Error())
				return
			}

			//! Release the tag buffer before reading the builders; the splitter has already
			//! separated thinking from answer text, so no post-hoc extraction is needed and
			//! finalContent stays byte-identical to what was streamed.
			splitter.Flush(emitTextDelta, emitTagThinking)
			if !started && h.refusalFallback(ctx, w, account, upstreamStopReason, refusal, credits) {
				return
			}
			ensureStarted()
			finalContent := contentBuilder.String()
			reasoningContent := reasoningBuilder.String()
			if !thinking {
				reasoningContent = ""
			}
			estimatedOutputTokens := estimateOpenAIOutputTokens(finalContent, reasoningContent, toolUses) + openTool.cutOutput
			inputTokens, outputTokens = h.promptOverheads.finalizeUsage(currentMessageModelID(payload), cut, inputTokens, outputTokens, searches.promptEstimate(estimatedInputTokens), realInputTokens, estimatedOutputTokens)
			inputTokens, outputTokens = searches.total(inputTokens, outputTokens)

			cacheDetails := resolveOpenAICacheUsage(h.promptCache, account.ID, payload, inputTokens)
			h.recordSuccessForApiKey(apiKeyReservation, inputTokens, outputTokens, credits)
			recordObservedSuccess(ctx, apiKeyReservation, account, model, inputTokens, outputTokens, credits,
				resolveCacheTokens(upstreamCache, cacheTokensFromOpenAIDetails(cacheDetails), inputTokens), upstreamStopReason, refusal)
			h.pool.RecordSuccess(account.ID)
			h.rememberAccount(ctx, payload, account)
			h.pool.RecordOutcome(account.ID, true, inputTokens+outputTokens, credits)

			//! Reasoning recovered from inline <thinking> tags never streamed, so announce
			//! it now and replay it as one delta before closing the item.
			if reasoningContent != "" && !reasoningAdded {
				finishMessage()
				ensureReasoningAdded()
				reasoningText.WriteString(reasoningContent)
				sendResponsesSSE(w, flusher, "response.reasoning_summary_text.delta", map[string]interface{}{
					"type":          "response.reasoning_summary_text.delta",
					"item_id":       reasoningItemID,
					"output_index":  reasoningOutputIndex,
					"summary_index": 0,
					"delta":         reasoningContent,
				})
			}
			finishReasoning()
			finishMessage()
			if !messageAdded && len(toolUses) == 0 && !cutItem && !emptyRefusal(upstreamStopReason, finalContent, toolUses) {
				reserveOutputItem(nextOutputIndex, buildResponsesMessageOutputItem(messageItemID, finalContent))
				nextOutputIndex++
			}
			if isRefusalStop(upstreamStopReason) {
				//! The calls already streamed stay in the output, but the stored turn must not
				//! wait for their results.
				toolUses = nil
				if refusal.Explanation != "" {
					item := responsesRefusalItem(refusal.Explanation)
					sendResponsesRefusal(w, flusher, nextOutputIndex, item)
					reserveOutputItem(nextOutputIndex, item)
					nextOutputIndex++
				}
			}
			response, storedMessages := buildResponsesCompletedObjectWithOutput(responseID, createdAt, prepared, outputItems, finalContent, toolUses, inputTokens, outputTokens)
			addResponsesCacheUsage(response, cacheDetails, reasoningTokenCount(reasoningContent, outputTokens))
			if len(toolUses) == 0 {
				upstreamStopReason = inferMaxTokensStop(upstreamStopReason, outputTokens, requestedMaxTokens(payload))
			}
			terminalEvent := applyResponsesStopReason(response, upstreamStopReason)
			storedMessages = withoutEmptyRefusalAnswer(response, storedMessages, upstreamStopReason, finalContent, toolUses)
			sendResponsesSSE(w, flusher, terminalEvent, map[string]interface{}{
				"type":     terminalEvent,
				"response": response,
			})
			if prepared.Store {
				if err := saveResponseState(responseStateFromObject(response, storedMessages)); err != nil {
					logger.Warnf("[Responses] Failed to persist response %s: %v", responseID, err)
				}
			}
			return
		}
		excluded[account.ID] = true
	}

	if lastErr == nil {
		status, errType, message := h.noAccountError(ctx, model, "server_error")
		recordFinalRequestForApiKey(ctx, apiKeyReservation, nil, model, 0, 0, 0, false, status, message)
		h.sendOpenAIError(w, status, errType, message)
		return
	}
	recordFinalRequestForApiKey(ctx, apiKeyReservation, lastAccount, model, 0, 0, 0, false, upstreamFailureStatus(lastErr), lastErr.Error())
	h.noteThrottleRetryAfter(ctx, model, lastErr)
	h.sendOpenAIUpstreamError(w, lastErr)
}

func sendResponsesSSE(w http.ResponseWriter, flusher http.Flusher, event string, data interface{}) {
	b, _ := json.Marshal(data)
	//! One write per event: a keepalive between the event and data lines would split it.
	fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event, string(b))
	flusher.Flush()
}

func buildResponsesCompletedObject(prepared *responsesPreparedRequest, content, reasoning string, toolUses []KiroToolUse, inputTokens, outputTokens int) (map[string]interface{}, []OpenAIMessage) {
	return buildResponsesCompletedObjectWithID("resp_"+uuid.NewString(), time.Now().Unix(), prepared, content, reasoning, toolUses, inputTokens, outputTokens)
}

func buildResponsesCompletedObjectWithID(id string, createdAt int64, prepared *responsesPreparedRequest, content, reasoning string, toolUses []KiroToolUse, inputTokens, outputTokens int) (map[string]interface{}, []OpenAIMessage) {
	output := buildResponsesOutput(content, reasoning, toolUses)
	for i, tu := range toolUses {
		output[len(output)-len(toolUses)+i] = buildPreparedResponsesToolOutputItem(prepared, tu)
	}
	return buildResponsesCompletedObjectWithOutput(id, createdAt, prepared, output, content, toolUses, inputTokens, outputTokens)
}

func buildResponsesCompletedObjectWithOutput(id string, createdAt int64, prepared *responsesPreparedRequest, output []map[string]interface{}, outputText string, toolUses []KiroToolUse, inputTokens, outputTokens int) (map[string]interface{}, []OpenAIMessage) {
	response := buildResponsesBaseObject(id, createdAt, "completed", prepared, output, outputText)
	response["usage"] = map[string]int{
		"input_tokens":  inputTokens,
		"output_tokens": outputTokens,
		"total_tokens":  inputTokens + outputTokens,
	}

	storedMessages := append([]OpenAIMessage(nil), prepared.StoredMessages...)
	storedMessages = append(storedMessages, responsesAssistantMessage(outputText, toolUses))
	return response, storedMessages
}

func applyResponsesStopReason(response map[string]interface{}, stopReason string) (terminalEvent string) {
	//! A length or content-filter stop is reported as "incomplete" so clients do not treat a cut-off answer as whole.
	status, incompleteReason := mapResponsesCompletion(stopReason)
	response["status"] = status
	if status == "incomplete" {
		response["incomplete_details"] = map[string]string{"reason": incompleteReason}
		return "response.incomplete"
	}
	response["incomplete_details"] = nil
	return "response.completed"
}

func buildResponsesBaseObject(id string, createdAt int64, status string, prepared *responsesPreparedRequest, output []map[string]interface{}, outputText string) map[string]interface{} {
	if output == nil {
		output = []map[string]interface{}{}
	}
	response := map[string]interface{}{
		"id":                   id,
		"object":               "response",
		"created_at":           createdAt,
		"status":               status,
		"model":                prepared.OpenAIRequest.Model,
		"previous_response_id": nil,
		"output":               output,
		"output_text":          outputText,
	}
	if prepared.PreviousResponse != "" {
		response["previous_response_id"] = prepared.PreviousResponse
	}
	if len(prepared.Metadata) > 0 {
		response["metadata"] = prepared.Metadata
	}
	return response
}

// emptyRefusal reports a refused turn with no words and no tool call: its answer is nothing.
func emptyRefusal(stopReason, content string, toolUses []KiroToolUse) bool {
	return content == "" && len(toolUses) == 0 && isRefusalStop(stopReason)
}

// withoutEmptyRefusalAnswer drops what an empty refusal would otherwise carry: the output's
// message item with no text (a completed message the model never wrote) and the empty assistant
// message a stored response would replay on previous_response_id. A refusal in words keeps both.
func withoutEmptyRefusalAnswer(response map[string]interface{}, stored []OpenAIMessage, stopReason, content string, toolUses []KiroToolUse) []OpenAIMessage {
	if !emptyRefusal(stopReason, content, toolUses) {
		return stored
	}
	if output, ok := response["output"].([]map[string]interface{}); ok {
		kept := make([]map[string]interface{}, 0, len(output))
		for _, item := range output {
			if item["type"] != "message" || isResponsesRefusalItem(item) {
				kept = append(kept, item)
			}
		}
		response["output"] = kept
	}
	if n := len(stored); n > 0 && stored[n-1].Role == "assistant" {
		stored = stored[:n-1]
	}
	return stored
}

func buildResponsesOutput(content, reasoning string, toolUses []KiroToolUse) []map[string]interface{} {
	output := make([]map[string]interface{}, 0, 2+len(toolUses))
	//! Reasoning precedes the message so clients render thinking before the answer.
	if reasoning != "" {
		output = append(output, buildResponsesReasoningOutputItem(reasoning))
	}
	if content != "" || len(toolUses) == 0 {
		output = append(output, buildResponsesMessageOutputItem("msg_"+uuid.NewString(), content))
	}
	for _, tu := range toolUses {
		output = append(output, buildResponsesToolOutputItem(tu))
	}
	return output
}

func buildResponsesMessageOutputItem(id, content string) map[string]interface{} {
	return buildResponsesMessageItemWithAnnotations(id, content, nil)
}

func buildResponsesMessageItemWithAnnotations(id, content string, annotations []interface{}) map[string]interface{} {
	if annotations == nil {
		annotations = []interface{}{}
	}
	return map[string]interface{}{
		"id":     id,
		"type":   "message",
		"status": "completed",
		"role":   "assistant",
		"content": []map[string]interface{}{{
			"type":        "output_text",
			"text":        content,
			"annotations": annotations,
		}},
	}
}

func buildResponsesReasoningOutputItem(reasoning string) map[string]interface{} {
	return buildResponsesReasoningOutputItemWithID("rs_"+uuid.NewString(), reasoning)
}

// ! Codex decodes reasoning items strictly: "summary" holds summary_text parts and
// ! "content" holds reasoning_text parts. A bare string or an empty summary leaves the
// ! client with nothing to render, so the thinking block vanishes after the stream ends.
func buildResponsesReasoningOutputItemWithID(id, reasoning string) map[string]interface{} {
	summary := []interface{}{}
	content := []interface{}{}
	//! Kiro's reasoning often opens with a blank line; the stream drops it, so this does too.
	reasoning = strings.TrimSpace(reasoning)
	if reasoning != "" {
		summary = append(summary, map[string]interface{}{"type": "summary_text", "text": reasoning})
		content = append(content, map[string]interface{}{"type": "reasoning_text", "text": reasoning})
	}
	return map[string]interface{}{
		"id":      id,
		"type":    "reasoning",
		"status":  "completed",
		"summary": summary,
		"content": content,
	}
}

func buildResponsesToolOutputItem(tu KiroToolUse) map[string]interface{} {
	args, _ := json.Marshal(tu.Input)
	return map[string]interface{}{
		"id":        tu.ToolUseID,
		"type":      "function_call",
		"status":    "completed",
		"call_id":   tu.ToolUseID,
		"name":      tu.Name,
		"arguments": string(args),
	}
}

func responsesAssistantMessage(content string, toolUses []KiroToolUse) OpenAIMessage {
	msg := OpenAIMessage{Role: "assistant", Content: content}
	if len(toolUses) == 0 {
		return msg
	}
	if content == "" {
		msg.Content = nil
	}
	msg.ToolCalls = make([]ToolCall, len(toolUses))
	for i, tu := range toolUses {
		args, _ := json.Marshal(tu.Input)
		msg.ToolCalls[i] = ToolCall{ID: tu.ToolUseID, Type: "function"}
		msg.ToolCalls[i].Function.Name = tu.Name
		msg.ToolCalls[i].Function.Arguments = string(args)
	}
	return msg
}

func responseStateFromObject(response map[string]interface{}, messages []OpenAIMessage) responseState {
	createdAt, _ := response["created_at"].(int64)
	if createdAt == 0 {
		if v, ok := response["created_at"].(float64); ok {
			createdAt = int64(v)
		}
	}
	previous, _ := response["previous_response_id"].(string)
	model, _ := response["model"].(string)
	status, _ := response["status"].(string)
	metadata, _ := response["metadata"].(map[string]interface{})
	return responseState{
		ID:                 responseIDFromObject(response),
		CreatedAt:          createdAt,
		PreviousResponseID: previous,
		Model:              model,
		Status:             status,
		Metadata:           metadata,
		Response:           response,
		Messages:           messages,
	}
}

func responseIDFromObject(response map[string]interface{}) string {
	id, _ := response["id"].(string)
	return id
}
