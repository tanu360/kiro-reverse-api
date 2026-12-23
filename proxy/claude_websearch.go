package proxy

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"kiro-proxy/textfmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"kiro-proxy/config"
	"kiro-proxy/logger"
	"kiro-proxy/proxypool"

	"github.com/google/uuid"
)

const (
	//! Claude Code's WebSearch tool sends this prefix in a sub-request whose only tool is native web_search.
	claudeCodeWebSearchPrefix = "Perform a web search for the query:"
	maxClaudeWebSearchUses    = 5
	webSearchTextChunkRunes   = 100
)

var (
	errNoWebSearchAccounts = errors.New("no available accounts for web_search")
	errNoClaudeAccounts    = errors.New("no available accounts")
)

type claudeWebSearchMode int

const (
	claudeWebSearchNone claudeWebSearchMode = iota
	claudeWebSearchDirect
	claudeWebSearchLoop
)

type claudeWebSearchRound struct {
	text     string
	thinking string
	toolUses []KiroToolUse
	// toolCut is set when the round's answer ended inside a tool call.
	toolCut      bool
	inputTokens  int
	outputTokens int
	credits      float64
	stopReason   string
	refusal      kiroRefusal
}

type webSearchOutcome struct {
	query   string
	results []WebSearchResult
	//! errorCode uses Anthropic's web_search_tool_result_error codes, e.g. "unavailable".
	errorCode string
	errorText string
}

func isNativeWebSearchTool(tool ClaudeTool) bool {
	//! Only the typed server tool counts; a client tool that is merely named web_search stays a client tool.
	return strings.TrimSpace(tool.Name) == webSearchToolName &&
		strings.HasPrefix(strings.ToLower(strings.TrimSpace(tool.Type)), "web_search_")
}

func hasNativeWebSearchTool(tools []ClaudeTool) bool {
	for _, tool := range tools {
		if isNativeWebSearchTool(tool) {
			return true
		}
	}
	return false
}

func clientToolShadowsWebSearch(tools []ClaudeTool) bool {
	//! A client tool with the same Kiro name wins; the model then calls that tool and the client runs it.
	kiroName := shortenToolName(sanitizeToolName(webSearchToolName))
	for _, tool := range tools {
		if !isNativeWebSearchTool(tool) && shortenToolName(sanitizeToolName(tool.Name)) == kiroName {
			return true
		}
	}
	return false
}

func withKiroWebSearchTool(tools []ClaudeTool) []ClaudeTool {
	if !hasNativeWebSearchTool(tools) {
		return tools
	}
	out := make([]ClaudeTool, 0, len(tools))
	for _, tool := range tools {
		if !isNativeWebSearchTool(tool) {
			out = append(out, tool)
		}
	}
	if clientToolShadowsWebSearch(tools) {
		return out
	}
	return append(out, ClaudeTool{
		Name:        webSearchToolName,
		Description: "Search the web for current information.",
		InputSchema: webSearchInputSchema(),
	})
}

func claudeWebSearchModeFor(req *ClaudeRequest) (claudeWebSearchMode, string) {
	if req == nil || !hasNativeWebSearchTool(req.Tools) || clientToolShadowsWebSearch(req.Tools) {
		return claudeWebSearchNone, ""
	}
	choice, name := claudeToolChoice(req.ToolChoice)
	if choice == "none" || (choice == "tool" && name != webSearchToolName) {
		return claudeWebSearchNone, ""
	}
	//! Only Claude Code's search sub-request skips the model; a chat that merely allows search still gets an answer.
	if len(req.Tools) == 1 {
		if query := claudeCodeSearchQuery(req.Messages); query != "" {
			return claudeWebSearchDirect, query
		}
	}
	return claudeWebSearchLoop, ""
}

func claudeCodeSearchQuery(messages []ClaudeMessage) string {
	for i := len(messages) - 1; i >= 0; i-- {
		if messages[i].Role != "user" {
			continue
		}
		for _, text := range claudeTextBlocks(messages[i].Content) {
			trimmed := strings.TrimSpace(text)
			if strings.HasPrefix(trimmed, claudeCodeWebSearchPrefix) {
				return strings.TrimSpace(strings.TrimPrefix(trimmed, claudeCodeWebSearchPrefix))
			}
		}
		return ""
	}
	return ""
}

func claudeTextBlocks(content interface{}) []string {
	switch c := content.(type) {
	case string:
		return []string{c}
	case []interface{}:
		texts := make([]string, 0, len(c))
		for _, raw := range c {
			block, ok := raw.(map[string]interface{})
			if !ok {
				continue
			}
			if blockType, _ := block["type"].(string); blockType != "text" {
				continue
			}
			if text, ok := block["text"].(string); ok {
				texts = append(texts, text)
			}
		}
		return texts
	}
	return nil
}

func resolveClaudeWebSearchMaxUses(tools []ClaudeTool) int {
	//! Client max_uses may lower the budget, never raise it past the proxy cap.
	maxUses := 0
	for _, tool := range tools {
		if isNativeWebSearchTool(tool) && tool.MaxUses > maxUses {
			maxUses = tool.MaxUses
		}
	}
	if maxUses <= 0 || maxUses > maxClaudeWebSearchUses {
		return maxClaudeWebSearchUses
	}
	return maxUses
}

func newServerToolUseID() string {
	return "srvtoolu_" + strings.ReplaceAll(uuid.NewString(), "-", "")
}

func webSearchPageAge(published string) interface{} {
	if text := webSearchPublishedText(published); text != "" {
		return text
	}
	return nil
}

// webSearchPublishedText is a search result's publish date as people write it; the model
// misread raw epoch milliseconds as dates years off. Other values pass through.
func webSearchPublishedText(published string) string {
	published = strings.TrimSpace(published)
	//! MCP sends epoch milliseconds; Anthropic shows page_age as a readable date.
	if ms, err := strconv.ParseInt(published, 10, 64); err == nil && ms > 0 {
		return time.UnixMilli(ms).UTC().Format("January 2, 2006")
	}
	return published
}

func webSearchResultBlocks(results []WebSearchResult) []map[string]interface{} {
	blocks := make([]map[string]interface{}, 0, len(results))
	for _, result := range results {
		blocks = append(blocks, map[string]interface{}{
			"type":              "web_search_result",
			"title":             result.Title,
			"url":               result.URL,
			"encrypted_content": result.Snippet,
			"page_age":          webSearchPageAge(result.PublishedDate),
		})
	}
	return blocks
}

func webSearchPresentationBlocks(outcome webSearchOutcome) []map[string]interface{} {
	id := newServerToolUseID()
	var resultContent interface{} = webSearchResultBlocks(outcome.results)
	if outcome.errorCode != "" {
		resultContent = map[string]interface{}{
			"type":       "web_search_tool_result_error",
			"error_code": outcome.errorCode,
		}
	}
	return []map[string]interface{}{
		{
			"type":  "server_tool_use",
			"id":    id,
			"name":  webSearchToolName,
			"input": map[string]interface{}{"query": outcome.query},
		},
		{
			"type":        "web_search_tool_result",
			"tool_use_id": id,
			"content":     resultContent,
		},
	}
}

func generateWebSearchSummary(query string, results []WebSearchResult) string {
	var b strings.Builder
	fmt.Fprintf(&b, "Here are the search results for %q:\n\n", query)
	if len(results) == 0 {
		b.WriteString("No results found.\n")
	}
	for i, result := range results {
		fmt.Fprintf(&b, "%d. **%s**\n", i+1, strings.TrimSpace(result.Title))
		if snippet := []rune(strings.TrimSpace(result.Snippet)); len(snippet) > 0 {
			if len(snippet) > 200 {
				snippet = append(snippet[:200], []rune("...")...)
			}
			fmt.Fprintf(&b, "   %s\n", string(snippet))
		}
		fmt.Fprintf(&b, "   Source: %s\n\n", result.URL)
	}
	b.WriteString("\nPlease note that these are web search results and may not be fully accurate or up-to-date.")
	return b.String()
}

func webSearchOutcomeToolResultText(outcome webSearchOutcome) string {
	if outcome.errorCode != "" {
		return "web_search failed (" + outcome.errorCode + "): " + outcome.errorText
	}
	return generateWebSearchSummary(outcome.query, outcome.results)
}

func webSearchResultHistoryText(content interface{}) string {
	items, ok := content.([]interface{})
	if !ok || len(items) == 0 {
		return ""
	}
	var b strings.Builder
	b.WriteString("\n\nWeb search results:")
	for _, raw := range items {
		item, ok := raw.(map[string]interface{})
		if !ok {
			continue
		}
		title := strings.TrimSpace(scalarString(item["title"]))
		url := strings.TrimSpace(scalarString(item["url"]))
		if title == "" && url == "" {
			continue
		}
		fmt.Fprintf(&b, "\n- %s (%s)", title, url)
	}
	return b.String()
}

func splitWebSearchToolUses(toolUses []KiroToolUse) (search, client []KiroToolUse) {
	for _, tu := range toolUses {
		//! Exact name only: Claude Code's own client tool "WebSearch" must reach the client.
		if tu.Name == webSearchToolName {
			search = append(search, tu)
		} else {
			client = append(client, tu)
		}
	}
	return search, client
}

func (h *Handler) searchWebWithFailover(ctx context.Context, model, query string) ([]WebSearchResult, *config.Account, error) {
	carry := rpmCarryFrom(ctx)
	since := carry.begin()
	excluded := make(map[string]bool)
	var lastErr error
	var lastAccount *config.Account
	for attempt := 0; attempt < newRequestRetryPlan().maxPerRequest; attempt++ {
		picked := time.Now()
		account := h.pool.GetNextForModelScoped(model, excluded, poolScopeFromContext(ctx))
		if account == nil {
			break
		}
		noteRPMPick(ctx, account, picked)
		excluded[account.ID] = true
		lastAccount = account
		traceAttemptStart(ctx, account, attemptEndpointWebSearch)
		if err := h.ensureValidTokenContext(ctx, account); err != nil {
			if ctx.Err() != nil {
				return nil, account, ctx.Err()
			}
			lastErr = err
			h.handleAccountFailure(account, err)
			recordAttemptError(ctx, account, model, 0, err)
			continue
		}
		results, err := performKiroWebSearch(ctx, account, query, 0)
		if err == nil {
			traceAttemptOK(ctx)
			carry.done(account.ID, since)
			return results, account, nil
		}
		if ctx.Err() != nil {
			return nil, account, ctx.Err()
		}
		//! Other MCP errors never touch account health: a 403 would ban an account that chats fine.
		if isSuspensionError(err) {
			h.handleAccountFailure(account, err)
		}
		lastErr = err
		logger.Warnf("[WebSearch] %s: search failed: %s", accountEmailForLog(account), proxypool.LogText(err))
		recordAttemptError(ctx, account, model, 0, err)
	}
	if lastErr == nil {
		lastErr = errNoWebSearchAccounts
	}
	//! This query is done; the next query's first try is not its failover or retry.
	traceAttemptGiveUp(ctx)
	return nil, lastAccount, lastErr
}

func (h *Handler) runWebSearches(ctx context.Context, model string, toolUses []KiroToolUse, used *int, maxUses int) []webSearchOutcome {
	outcomes := make([]webSearchOutcome, 0, len(toolUses))
	for _, tu := range toolUses {
		outcome := webSearchOutcome{query: webSearchQueryFromInput(tu.Input)}
		switch {
		case outcome.query == "":
			outcome.errorCode, outcome.errorText = "invalid_input", "query is required"
		case *used >= maxUses:
			outcome.errorCode, outcome.errorText = "max_uses_exceeded", fmt.Sprintf("the web_search limit of %s is reached; answer with the results you have", textfmt.Count(maxUses, "use", "uses"))
		default:
			*used++
			results, _, err := h.searchWebWithFailover(ctx, model, outcome.query)
			if err != nil {
				outcome.errorCode, outcome.errorText = "unavailable", upstreamErrorText(err)
			}
			outcome.results = results
		}
		outcomes = append(outcomes, outcome)
	}
	return outcomes
}

func (h *Handler) handleClaudeDirectWebSearch(w http.ResponseWriter, r *http.Request, model, query string, estimatedInputTokens int, apiKeyReservation *apiKeyUsageReservation, stream bool) {
	defer apiKeyReservation.release()

	results, account, err := h.searchWebWithFailover(r.Context(), model, query)
	//! Only here: the loop path searches after its final round and must keep the answering account.
	noteResponseAccount(r.Context(), account)
	if err != nil {
		if isContextCanceledError(err) {
			recordClientDisconnect(r.Context(), apiKeyReservation, account, model)
			return
		}
		if errors.Is(err, errNoWebSearchAccounts) {
			//! No account was tried: 404, 429 (RPM limit) or 503, the same answer as a chat request.
			status, errType, message := h.noAccountError(r.Context(), model, "api_error")
			recordFinalRequestForApiKey(r.Context(), apiKeyReservation, account, model, 0, 0, 0, false, status, message)
			h.sendClaudeError(w, status, errType, "Web search failed: "+message)
			return
		}
		//! An MCP failure is untyped and stays 502; a typed one answers as on /v1/messages.
		status := upstreamFailureStatusOr(err, http.StatusBadGateway)
		recordFinalRequestForApiKey(r.Context(), apiKeyReservation, account, model, 0, 0, 0, false, status, err.Error())
		setUpstreamRetryAfter(w, err)
		h.sendClaudeError(w, status, claudeUpstreamErrorType(err), "Web search failed: "+upstreamErrorText(err))
		return
	}

	content := []map[string]interface{}{{"type": "text", "text": fmt.Sprintf("I'll search for %q.", query)}}
	content = append(content, webSearchPresentationBlocks(webSearchOutcome{query: query, results: results})...)
	content = append(content, map[string]interface{}{"type": "text", "text": generateWebSearchSummary(query, results)})

	inputTokens := estimatedInputTokens
	outputTokens := estimateWebSearchContentTokens(content)
	h.recordSuccessForApiKey(apiKeyReservation, inputTokens, outputTokens, 0)
	recordFinalRequestForApiKey(r.Context(), apiKeyReservation, account, model, inputTokens, outputTokens, 0, true, 200, "")

	h.writeClaudeWebSearchResponse(w, stream, model, content, "end_turn", kiroRefusal{}, inputTokens, outputTokens, 1, promptCacheUsage{})
}

func (h *Handler) runClaudeWebSearchLoop(w http.ResponseWriter, r *http.Request, req *ClaudeRequest, thinking bool, thinkingOpts claudeThinkingResponseOptions, estimatedInputTokens int, cacheProfile *promptCacheProfile, apiKeyReservation *apiKeyUsageReservation) {
	defer apiKeyReservation.release()
	//! One client request, one RPM-limit start, however many rounds and searches it runs.
	ctx := withRPMCarry(r.Context(), h.pool)
	carry := rpmCarryFrom(ctx)

	promptTokens, askedModel := estimatedInputTokens, req.Model
	working := *req
	working.Messages = append([]ClaudeMessage(nil), req.Messages...)
	maxUses := resolveClaudeWebSearchMaxUses(req.Tools)
	presented := make([]map[string]interface{}, 0)
	searches := 0
	var usage webSearchLoopUsage
	var lastAccount, firstAccount *config.Account
	firstInputTokens := 0
	finish := func(success bool, status int, message string) {
		h.recordWebSearchLoop(r.Context(), apiKeyReservation, lastAccount, req.Model, &usage, success, status, message)
	}

	//! Every search round spends budget, so at most maxUses+2 upstream calls run before the final answer.
	for roundIdx := 0; ; roundIdx++ {
		if roundIdx > 0 {
			estimatedInputTokens = estimateClaudeRequestInputTokens(cloneClaudeRequestForThinking(&working, thinking))
		}
		since := carry.begin()
		round, account, err := h.callClaudeRoundWithFailover(ctx, &working, thinking, estimatedInputTokens, req.Model == askedModel)
		if working.Model != req.Model {
			//! A fallback model took a refused round over, and answers the rounds after it too.
			w.Header().Set(refusedModelHeader, req.Model)
			req.Model = working.Model
			cacheProfile = h.promptCache.BuildClaudeProfile(cloneClaudeRequestForThinking(req, thinking), promptTokens)
		}
		if account != nil {
			lastAccount = account
		}
		if err != nil {
			if isContextCanceledError(err) {
				finish(false, clientClosedRequestStatus, clientDisconnectedMessage)
				return
			}
			if errors.Is(err, errNoClaudeAccounts) {
				//! Same answer as the plain Claude path, so clients see one message for an empty pool or unknown model.
				status, errType, message := h.noAccountError(ctx, req.Model, "api_error")
				finish(false, status, message)
				h.sendClaudeError(w, status, errType, message)
				return
			}
			//! The same status, type and Retry-After as the plain path: a 400 must not read as retryable.
			finish(false, upstreamFailureStatus(err), err.Error())
			h.noteThrottleRetryAfter(ctx, req.Model, err)
			h.sendClaudeUpstreamError(w, err)
			return
		}
		carry.done(account.ID, since)
		if firstAccount == nil {
			firstAccount, firstInputTokens = account, round.inputTokens
		}
		usage.add(account.ID, round.inputTokens, round.outputTokens, round.credits)
		//! The client request is counted once, by recordWebSearchLoop after the last round.
		h.pool.RecordSuccess(account.ID)

		logMessage := ""
		if isRefusalStop(round.stopReason) {
			round.toolUses, logMessage = nil, round.refusal.logMessage()
		}
		searchUses, clientUses := splitWebSearchToolUses(round.toolUses)
		if len(searchUses) > 0 && len(clientUses) == 0 && !round.toolCut && round.stopReason != stopRepetition && roundIdx <= maxUses {
			outcomes := h.runWebSearches(ctx, req.Model, searchUses, &searches, maxUses)
			if ctx.Err() != nil {
				finish(false, clientClosedRequestStatus, clientDisconnectedMessage)
				return
			}
			appendWebSearchRound(&working, round, searchUses, outcomes)
			// The requested server tool has run; follow-up rounds may answer normally.
			working.ToolChoice = map[string]interface{}{"type": "auto"}
			//! What the round wrote before searching is part of the answer, as on Anthropic's
			//! own API ("I'll search for…" before server_tool_use); the model's history has it too.
			if strings.TrimSpace(round.text) != "" {
				presented = append(presented, map[string]interface{}{"type": "text", "text": round.text})
			}
			for _, outcome := range outcomes {
				presented = append(presented, webSearchPresentationBlocks(outcome)...)
			}
			continue
		}

		//! Final round: searches next to client tools still run, but only the client sees their results.
		content := append([]map[string]interface{}(nil), presented...)
		finalText := round.text
		if thinking && round.thinking != "" {
			switch {
			case thinkingOpts.OmitDisplay:
				content = append(content, map[string]interface{}{"type": "thinking", "thinking": ""})
			case thinkingOpts.Format == "think":
				finalText = "<think>" + round.thinking + "</think>" + finalText
			case thinkingOpts.Format == "reasoning_content":
				finalText = round.thinking + finalText
			default:
				content = append(content, map[string]interface{}{"type": "thinking", "thinking": round.thinking})
			}
		}
		if strings.TrimSpace(finalText) != "" {
			content = append(content, map[string]interface{}{"type": "text", "text": finalText})
		}
		for _, tu := range round.toolUses {
			if tu.Name == webSearchToolName {
				outcomes := h.runWebSearches(ctx, req.Model, []KiroToolUse{tu}, &searches, maxUses)
				content = append(content, webSearchPresentationBlocks(outcomes[0])...)
				continue
			}
			input := tu.Input
			if input == nil {
				input = map[string]interface{}{}
			}
			content = append(content, map[string]interface{}{
				"type":  "tool_use",
				"id":    tu.ToolUseID,
				"name":  tu.Name,
				"input": input,
			})
		}
		if ctx.Err() != nil {
			finish(false, clientClosedRequestStatus, clientDisconnectedMessage)
			return
		}

		runnable := len(clientUses)
		if round.toolCut {
			//! The answer ended inside a call, so its stop reason counts, not the calls before.
			runnable = 0
		}
		stopReason := mapClaudeStopReason(round.stopReason, runnable)
		//! The client's prompt is the first round's, so its split is computed against Kiro's
		//! count of that round, on its account, as the plain path computes it. Every account
		//! that answered a round read the prompt, and records it. Without this, a Claude Code
		//! turn that declares web_search never cached.
		cacheUsage := h.promptCache.Compute(firstAccount.ID, cacheProfile.withTotal(firstInputTokens))
		usage.cache = resolveCacheTokens(cacheTokenCounts{}, cacheTokensFromPromptCache(cacheUsage), usage.inTokens)
		for accountID := range usage.perAccount {
			h.promptCache.Update(accountID, cacheProfile)
		}
		h.recordSuccessForApiKey(apiKeyReservation, usage.inTokens, usage.outTokens, usage.credits)
		noteStopReason(ctx, round.stopReason)
		finish(true, http.StatusOK, logMessage)

		h.writeClaudeWebSearchResponse(w, req.Stream, req.Model, content, stopReason, round.refusal, usage.inTokens, usage.outTokens, searches, cacheUsage)
		return
	}
}

// webSearchLoopUsage sums the tokens and credits of a web search loop's
// rounds, in total and per account. Each round picks its account on its own,
// so a loop that failed over spent quota on more than one.
type webSearchLoopUsage struct {
	inTokens, outTokens int
	credits             float64
	perAccount          map[string]webSearchAccountUsage
	// cache is the prompt cache split of a loop that answered, within inTokens.
	cache cacheTokenCounts
}

type webSearchAccountUsage struct {
	tokens  int
	credits float64
}

func (u *webSearchLoopUsage) add(accountID string, inTokens, outTokens int, credits float64) {
	u.inTokens += inTokens
	u.outTokens += outTokens
	u.credits += credits
	if u.perAccount == nil {
		u.perAccount = make(map[string]webSearchAccountUsage)
	}
	share := u.perAccount[accountID]
	share.tokens += inTokens + outTokens
	share.credits += credits
	u.perAccount[accountID] = share
}

// recordWebSearchLoop logs the loop's final outcome, success or not, with every
// finished round's tokens and credits, on the account that answered last. The
// request log and the heatmap (rebuilt from that log) name one account per
// request, so they carry the totals; each account's own counters get only the
// rounds it served, and only the last account counts the request.
func (h *Handler) recordWebSearchLoop(ctx context.Context, apiKeyReservation *apiKeyUsageReservation, last *config.Account, model string, usage *webSearchLoopUsage, success bool, status int, message string) {
	accountID, email := accountIdentity(last)
	getObserveStore().RecordTracedRequestWithCache(requestTraceFromContext(ctx), accountID, apiKeyReservation.apiKeyID(), apiKeyReservation.apiKeyValue(), email, model, usage.inTokens, usage.outTokens, usage.credits, success, status, message, usage.cache)
	for id, share := range usage.perAccount {
		if id != accountID {
			h.pool.AddUsage(id, share.tokens, share.credits)
		}
	}
	if accountID != "" {
		own := usage.perAccount[accountID]
		h.pool.RecordOutcome(accountID, success, own.tokens, own.credits)
	}
}

// callClaudeRoundWithFailover asks req's model for one round. With canFallBack a refusal is asked
// again of the refusal fallback model, which req then names.
func (h *Handler) callClaudeRoundWithFailover(ctx context.Context, req *ClaudeRequest, thinking bool, estimatedInputTokens int, canFallBack bool) (*claudeWebSearchRound, *config.Account, error) {
	payload := ClaudeToKiro(req, thinking)
	h.applyReasoningEffort(payload, req.Model, claudeOutputEffort(req))
	noteRequestEffort(ctx, claudeOutputEffort(req), payload)
	applyClaudeThinkingBudget(payload, req.Thinking)
	h.applyThinkingInstruction(payload)
	excluded := make(map[string]bool)
	var lastErr error
	var lastAccount *config.Account

	retryPlan := newRequestRetryPlan()
	totalAttempts := 0
	for totalAttempts < retryPlan.maxPerRequest && !endsFailover(lastErr) {
		account := h.pickAccount(ctx, payload, req.Model, excluded)
		if account == nil {
			break
		}
		for accountAttempt := 0; accountAttempt < retryPlan.maxPerAccount && totalAttempts < retryPlan.maxPerRequest; accountAttempt++ {
			totalAttempts++
			traceAttemptStart(ctx, account, "")
			round, err := h.callClaudeRound(ctx, account, payload, req.Model, thinking, estimatedInputTokens)
			if err == nil {
				if canFallBack {
					if model := h.refusalFallbackModel(ctx, account, req.Model, estimatedInputTokens, round.stopReason, round.refusal, round.credits); model != "" {
						req.Model = model
						return h.callClaudeRoundWithFailover(ctx, req, thinking, estimatedInputTokens, false)
					}
				}
				traceAttemptOK(ctx)
				h.rememberAccount(ctx, payload, account)
				return round, account, nil
			}
			lastErr = err
			lastAccount = account
			if isContextCanceledError(err) {
				return nil, account, err
			}
			h.handleAttemptFailure(account, req.Model, err)
			recordAttemptError(ctx, account, req.Model, 0, err)
			if retryPlan.canRetrySameAccount(err, accountAttempt, totalAttempts) {
				retryPlan.waitBeforeRetry(ctx, totalAttempts)
				continue
			}
			if retryPlan.shouldBackoffBeforeNextAccount(err, totalAttempts) {
				retryPlan.waitBeforeRetry(ctx, totalAttempts)
			}
			break
		}
		excluded[account.ID] = true
	}
	if lastErr == nil {
		lastErr = errNoClaudeAccounts
	}
	return nil, lastAccount, lastErr
}

func (h *Handler) callClaudeRound(ctx context.Context, account *config.Account, payload *KiroPayload, model string, thinking bool, estimatedInputTokens int) (*claudeWebSearchRound, error) {
	if err := h.ensureValidTokenContext(ctx, account); err != nil {
		return nil, err
	}
	var text, reasoning string
	var toolUses []KiroToolUse
	var openTool openToolCall
	var inputTokens, outputTokens, realInputTokens int
	var credits float64
	var stopReason string
	var refusal kiroRefusal
	callback := &KiroStreamCallback{
		OnText: func(t string, isThinking bool) {
			if isThinking {
				reasoning += t
			} else {
				text += t
			}
		},
		OnToolUse:  func(tu KiroToolUse) { toolUses = append(toolUses, tu) },
		OnToolCut:  func(call KiroToolInput) { openTool.cutShort(call) },
		OnComplete: func(inTok, outTok int) { inputTokens, outputTokens = inTok, outTok },
		OnCredits:  func(c float64) { credits = c },
		OnContextUsage: func(pct float64) {
			realInputTokens = int(pct * float64(getContextWindowSize(model)) / 100.0)
		},
		OnStopReason: func(reason string) { stopReason = reason },
		OnRefusal:    func(r kiroRefusal) { refusal = r },
	}
	call := func(ctx context.Context, cb *KiroStreamCallback) error {
		return CallKiroAPIContext(ctx, account, payload, cb)
	}
	var cut outputCut
	callback.OnOutputCut = cut.record
	var err error
	//! Rounds run without the client's output limits; only a reply that repeats itself is cut.
	if repeats := newRepeatBreaker(); repeats != nil {
		err = (&outputLimiter{repeats: repeats, downstream: callback}).run(ctx, call)
	} else {
		err = call(ctx, callback)
	}
	if err != nil {
		return nil, err
	}
	text, extracted := answerFromContent(text, stopReason)
	if reasoning == "" {
		reasoning = extracted
	}
	if !thinking {
		reasoning = ""
	}
	inputTokens, outputTokens = h.promptOverheads.finalizeUsage(currentMessageModelID(payload), cut, inputTokens, outputTokens, estimatedInputTokens, realInputTokens, estimateClaudeOutputTokens(text, reasoning, toolUses)+openTool.cutOutput)
	return &claudeWebSearchRound{
		text:         text,
		thinking:     reasoning,
		toolUses:     toolUses,
		toolCut:      openTool.cut,
		inputTokens:  inputTokens,
		outputTokens: outputTokens,
		credits:      credits,
		stopReason:   stopReason,
		refusal:      refusal,
	}, nil
}

func appendWebSearchRound(req *ClaudeRequest, round *claudeWebSearchRound, toolUses []KiroToolUse, outcomes []webSearchOutcome) {
	//! []interface{} is the shape JSON decoding gives, so ClaudeToKiro reads these blocks like client history.
	assistant := make([]interface{}, 0, len(toolUses)+1)
	if strings.TrimSpace(round.text) != "" {
		assistant = append(assistant, map[string]interface{}{"type": "text", "text": round.text})
	}
	results := make([]interface{}, 0, len(toolUses))
	for i, tu := range toolUses {
		input := tu.Input
		if input == nil {
			input = map[string]interface{}{}
		}
		assistant = append(assistant, map[string]interface{}{
			"type":  "tool_use",
			"id":    tu.ToolUseID,
			"name":  tu.Name,
			"input": input,
		})
		results = append(results, map[string]interface{}{
			"type":        "tool_result",
			"tool_use_id": tu.ToolUseID,
			"is_error":    outcomes[i].errorCode != "",
			"content":     webSearchOutcomeToolResultText(outcomes[i]),
		})
	}
	req.Messages = append(req.Messages,
		ClaudeMessage{Role: "assistant", Content: assistant},
		ClaudeMessage{Role: "user", Content: results},
	)
}

func estimateWebSearchContentTokens(content []map[string]interface{}) int {
	total := 0
	for _, block := range content {
		switch block["type"] {
		case "text":
			text, _ := block["text"].(string)
			total += estimateApproxTokens(text)
		case "tool_use", "server_tool_use":
			name, _ := block["name"].(string)
			total += estimateApproxTokens(name) + estimateJSONTokens(block["input"])
		case "web_search_tool_result":
			total += estimateJSONTokens(block["content"])
		}
	}
	if total < 1 {
		return 1
	}
	return total
}

// webSearchUsage is the usage the plain Messages path reports, cache split included, with the
// searches the request ran.
func webSearchUsage(inputTokens, outputTokens, searches int, cache promptCacheUsage) map[string]interface{} {
	usage := buildClaudeUsageMap(inputTokens, outputTokens, cache, true)
	usage["server_tool_use"] = map[string]interface{}{"web_search_requests": searches}
	return usage
}

func (h *Handler) writeClaudeWebSearchResponse(w http.ResponseWriter, stream bool, model string, content []map[string]interface{}, stopReason string, refusal kiroRefusal, inputTokens, outputTokens, searches int, cache promptCacheUsage) {
	msgID := "msg_" + uuid.New().String()
	if !stream {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		message := map[string]interface{}{
			"id":            msgID,
			"type":          "message",
			"role":          "assistant",
			"model":         model,
			"content":       content,
			"stop_reason":   stopReason,
			"stop_sequence": nil,
			"usage":         webSearchUsage(inputTokens, outputTokens, searches, cache),
		}
		if details := claudeStopDetails(stopReason, refusal); details != nil {
			message["stop_details"] = details
		}
		json.NewEncoder(w).Encode(message)
		return
	}

	flusher, ok := w.(http.Flusher)
	if !ok {
		h.sendClaudeError(w, http.StatusInternalServerError, "api_error", "Streaming not supported")
		return
	}
	setSSEHeaders(w)

	h.sendSSE(w, flusher, "message_start", map[string]interface{}{
		"type": "message_start",
		"message": map[string]interface{}{
			"id":            msgID,
			"type":          "message",
			"role":          "assistant",
			"model":         model,
			"content":       []interface{}{},
			"stop_reason":   nil,
			"stop_sequence": nil,
			"usage":         webSearchUsage(inputTokens, 0, 0, cache),
		},
	})
	for index, block := range content {
		h.sendWebSearchContentBlock(w, flusher, index, block)
	}
	h.sendSSE(w, flusher, "message_delta", map[string]interface{}{
		"type":  "message_delta",
		"delta": claudeStopDelta(stopReason, nil, refusal),
		//! The whole usage, as the plain stream's message_delta repeats message_start's split.
		"usage": webSearchUsage(inputTokens, outputTokens, searches, cache),
	})
	h.sendSSE(w, flusher, "message_stop", map[string]interface{}{"type": "message_stop"})
}

func (h *Handler) sendWebSearchContentBlock(w http.ResponseWriter, flusher http.Flusher, index int, block map[string]interface{}) {
	blockType, _ := block["type"].(string)
	start := block
	var deltas []map[string]interface{}
	switch blockType {
	case "thinking":
		start = map[string]interface{}{"type": "thinking", "thinking": ""}
		text, _ := block["thinking"].(string)
		for _, chunk := range chunkByRunes(text, webSearchTextChunkRunes) {
			deltas = append(deltas, map[string]interface{}{"type": "thinking_delta", "thinking": chunk})
		}
	case "text":
		start = map[string]interface{}{"type": "text", "text": ""}
		text, _ := block["text"].(string)
		for _, chunk := range chunkByRunes(text, webSearchTextChunkRunes) {
			deltas = append(deltas, map[string]interface{}{"type": "text_delta", "text": chunk})
		}
	case "tool_use", "server_tool_use":
		//! Like the real API: empty input on start, then the whole input as one input_json_delta.
		start = make(map[string]interface{}, len(block))
		for k, v := range block {
			start[k] = v
		}
		start["input"] = map[string]interface{}{}
		partial, _ := json.Marshal(block["input"])
		deltas = append(deltas, map[string]interface{}{"type": "input_json_delta", "partial_json": string(partial)})
	}
	h.sendSSE(w, flusher, "content_block_start", map[string]interface{}{
		"type":          "content_block_start",
		"index":         index,
		"content_block": start,
	})
	for _, delta := range deltas {
		h.sendSSE(w, flusher, "content_block_delta", map[string]interface{}{
			"type":  "content_block_delta",
			"index": index,
			"delta": delta,
		})
	}
	h.sendSSE(w, flusher, "content_block_stop", map[string]interface{}{
		"type":  "content_block_stop",
		"index": index,
	})
}

func chunkByRunes(s string, size int) []string {
	runes := []rune(s)
	if len(runes) == 0 {
		return nil
	}
	if size <= 0 {
		return []string{s}
	}
	chunks := make([]string, 0, (len(runes)+size-1)/size)
	for i := 0; i < len(runes); i += size {
		end := i + size
		if end > len(runes) {
			end = len(runes)
		}
		chunks = append(chunks, string(runes[i:end]))
	}
	return chunks
}
