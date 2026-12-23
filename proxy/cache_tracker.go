package proxy

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"maps"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const defaultPromptCacheTTL = 5 * time.Minute

const (
	//! Anthropic ignores cache prefixes below the model-specific token floor.
	defaultMinCacheableTokens = 1024
	opusMinCacheableTokens    = 4096
)

type promptCacheUsage struct {
	CacheCreationInputTokens   int
	CacheReadInputTokens       int
	CacheCreation5mInputTokens int
	CacheCreation1hInputTokens int
}

type promptCacheBreakpoint struct {
	Fingerprint      [32]byte
	CumulativeTokens int
	TTL              time.Duration
}

type promptCacheProfile struct {
	Breakpoints      []promptCacheBreakpoint
	TotalInputTokens int
	Model            string
}

func minCacheableTokensForModel(model string) int {
	lower := strings.ToLower(model)
	if strings.Contains(lower, "opus") {
		return opusMinCacheableTokens
	}
	return defaultMinCacheableTokens
}

type promptCacheEntry struct {
	ExpiresAt time.Time
	TTL       time.Duration
}

type promptCacheTracker struct {
	mu               sync.Mutex
	entriesByAccount map[string]map[[32]byte]promptCacheEntry
	maxSupportedTTL  time.Duration
}

func newPromptCacheTracker(maxTTL time.Duration) *promptCacheTracker {
	if maxTTL <= 0 {
		maxTTL = defaultPromptCacheTTL
	}
	return &promptCacheTracker{
		entriesByAccount: make(map[string]map[[32]byte]promptCacheEntry),
		maxSupportedTTL:  maxTTL,
	}
}

func (t *promptCacheTracker) BuildClaudeProfile(req *ClaudeRequest, totalInputTokens int) *promptCacheProfile {
	blocks := flattenClaudeCacheBlocks(req)
	if len(blocks) == 0 {
		return nil
	}

	hasher := sha256.New()
	breakpoints := make([]promptCacheBreakpoint, 0)
	cumulativeTokens := 0
	var activeTTL time.Duration

	for _, block := range blocks {
		if block.Canonical != "" {
			writeHashChunk(hasher, block.Canonical)
		}
		cumulativeTokens += block.Tokens

		//! After an explicit cache marker, message ends become reusable prefix boundaries.
		breakpointTTL := time.Duration(0)
		if block.TTL > 0 {
			breakpointTTL = block.TTL
			activeTTL = block.TTL
		} else if block.IsMessageEnd && activeTTL > 0 {
			breakpointTTL = activeTTL
		}

		if breakpointTTL <= 0 {
			continue
		}

		var fingerprint [32]byte
		copy(fingerprint[:], hasher.Sum(nil))
		breakpoints = append(breakpoints, promptCacheBreakpoint{
			Fingerprint:      fingerprint,
			CumulativeTokens: cumulativeTokens,
			TTL:              breakpointTTL,
		})
	}

	if len(breakpoints) == 0 {
		return nil
	}

	if totalInputTokens < cumulativeTokens {
		totalInputTokens = cumulativeTokens
	}

	return &promptCacheProfile{
		Breakpoints:      breakpoints,
		TotalInputTokens: totalInputTokens,
		Model:            req.Model,
	}
}

// BuildOpenAIProfile creates a conservative, local-only cache profile for an
// OpenAI request after it has been translated to Kiro's wire payload. Only
// stable conversation material is fingerprinted: model, previous history,
// tool definitions, and inference configuration. The current user message,
// images, and current tool-result bodies are deliberately excluded so they are
// never reported as cache hits.
func (t *promptCacheTracker) BuildOpenAIProfile(payload *KiroPayload, totalInputTokens int) *promptCacheProfile {
	if t == nil || payload == nil || totalInputTokens <= 0 {
		return nil
	}

	current := payload.ConversationState.CurrentMessage.UserInputMessage
	stable := map[string]interface{}{
		"model":            current.ModelID,
		"inference_config": payload.InferenceConfig,
	}
	if current.UserInputMessageContext != nil {
		// Tools are stable prompt material. Tool results belong to the current
		// dynamic turn and must not participate in a cache-hit estimate.
		stable["tools"] = current.UserInputMessageContext.Tools
	}

	// Keep a cumulative breakpoint after every historic message. A follow-up
	// request may append new history, but it can still reuse an earlier stable
	// prefix. The current dynamic message is intentionally never appended.
	//! Each part counts as the request estimate counts what it came from. Counted as its JSON,
	//! keys and escapes included, a text-only history came to about a third more.
	hasher := sha256.New()
	writeHashChunk(hasher, canonicalizeCacheValue(stable))
	cumulativeTokens := 0
	if current.UserInputMessageContext != nil {
		for _, tool := range current.UserInputMessageContext.Tools {
			cumulativeTokens += estimateKiroToolTokens(tool)
		}
	}

	breakpoints := make([]promptCacheBreakpoint, 0, len(payload.ConversationState.History)+1)
	appendBreakpoint := func() {
		if cumulativeTokens < minCacheableTokensForModel(current.ModelID) {
			return
		}
		fingerprint := [32]byte{}
		copy(fingerprint[:], hasher.Sum(nil))
		breakpoints = append(breakpoints, promptCacheBreakpoint{
			Fingerprint:      fingerprint,
			CumulativeTokens: minInt(cumulativeTokens, totalInputTokens),
			TTL:              defaultPromptCacheTTL,
		})
	}
	appendBreakpoint()
	for _, historyMessage := range payload.ConversationState.History {
		message, refs := historyWithoutInlineData(historyMessage)
		writeHashChunk(hasher, canonicalizeCacheValue(message))
		//! Every image and document is left out, in order, so the message's text
		//! fixes how many sums follow it.
		for _, ref := range refs {
			hasher.Write(ref[:])
		}
		cumulativeTokens += estimateKiroHistoryTokens(historyMessage)
		appendBreakpoint()
	}
	if len(breakpoints) == 0 {
		return nil
	}

	return &promptCacheProfile{
		Breakpoints:      breakpoints,
		TotalInputTokens: totalInputTokens,
		Model:            current.ModelID,
	}
}

// historyWithoutInlineData returns msg with the base64 of its images and
// documents left out of its text, and the refs that stand for them, in order.
func historyWithoutInlineData(msg KiroHistoryMessage) (KiroHistoryMessage, []cacheDataRef) {
	user := msg.UserInputMessage
	if user == nil || len(user.Images)+len(user.Documents) == 0 {
		return msg, nil
	}
	refs := make([]cacheDataRef, 0, len(user.Images)+len(user.Documents))
	stripped := *user
	stripped.Images = make([]KiroImage, len(user.Images))
	for i, img := range user.Images {
		refs = append(refs, sumString(img.Source.Bytes))
		stripped.Images[i].Format = img.Format
	}
	stripped.Documents = make([]KiroDocument, len(user.Documents))
	for i, doc := range user.Documents {
		refs = append(refs, sumString(doc.Source.Bytes))
		stripped.Documents[i] = KiroDocument{Format: doc.Format, Name: doc.Name}
	}
	msg.UserInputMessage = &stripped
	return msg, refs
}

// withTotal is the profile of the same prompt counted as total tokens.
func (p *promptCacheProfile) withTotal(total int) *promptCacheProfile {
	if p == nil {
		return nil
	}
	counted := *p
	counted.TotalInputTokens = total
	return &counted
}

func (t *promptCacheTracker) Compute(accountID string, profile *promptCacheProfile) promptCacheUsage {
	if t == nil || profile == nil || len(profile.Breakpoints) == 0 || accountID == "" {
		return promptCacheUsage{}
	}

	minTokens := minCacheableTokensForModel(profile.Model)
	last := profile.Breakpoints[len(profile.Breakpoints)-1]
	//! Update stores a breakpoint of minTokens or more, so the same rule decides what is written.
	if last.CumulativeTokens < minTokens {
		return promptCacheUsage{}
	}
	//! One token always stays uncached, so input_tokens is never 0 (billedClaudeInputTokens).
	lastTokens := maxInt(minInt(last.CumulativeTokens, profile.TotalInputTokens-1), 0)
	now := time.Now()

	t.mu.Lock()
	defer t.mu.Unlock()
	t.pruneExpiredLocked(now)

	entries := t.entriesByAccount[accountID]
	if len(entries) == 0 {
		cache5m, cache1h := computePromptCacheTTLBreakdownLimited(profile, 0, lastTokens)
		return promptCacheUsage{
			CacheCreationInputTokens:   lastTokens,
			CacheReadInputTokens:       0,
			CacheCreation5mInputTokens: cache5m,
			CacheCreation1hInputTokens: cache1h,
		}
	}

	//! Leave some fresh input uncached so cache usage does not report impossible 100% hits.
	maxCacheable := int(float64(profile.TotalInputTokens) * 0.85)
	if lastTokens > maxCacheable {
		lastTokens = maxCacheable
	}

	matchedTokens := 0
	for i := len(profile.Breakpoints) - 1; i >= 0; i-- {
		breakpoint := profile.Breakpoints[i]

		if breakpoint.CumulativeTokens < minTokens {
			continue
		}
		//! Only read: Update refreshes what a prompt reused once its response succeeds. Refreshed
		//! here, an attempt that failed over kept its account's cache alive.
		entry, ok := entries[breakpoint.Fingerprint]
		if !ok || entry.ExpiresAt.Before(now) {
			continue
		}
		matchedTokens = minInt(breakpoint.CumulativeTokens, profile.TotalInputTokens)
		if matchedTokens > lastTokens {
			matchedTokens = lastTokens
		}
		break
	}

	creation := maxInt(lastTokens-matchedTokens, 0)
	cache5m, cache1h := computePromptCacheTTLBreakdownLimited(profile, matchedTokens, creation)
	return promptCacheUsage{
		CacheCreationInputTokens:   creation,
		CacheReadInputTokens:       matchedTokens,
		CacheCreation5mInputTokens: cache5m,
		CacheCreation1hInputTokens: cache1h,
	}
}

func (t *promptCacheTracker) Update(accountID string, profile *promptCacheProfile) {
	if t == nil || profile == nil || len(profile.Breakpoints) == 0 || accountID == "" {
		return
	}

	minTokens := minCacheableTokensForModel(profile.Model)
	now := time.Now()
	t.mu.Lock()
	defer t.mu.Unlock()
	t.pruneExpiredLocked(now)

	entries := t.entriesByAccount[accountID]
	if entries == nil {
		entries = make(map[[32]byte]promptCacheEntry)
		t.entriesByAccount[accountID] = entries
	}

	for _, breakpoint := range profile.Breakpoints {

		if breakpoint.CumulativeTokens < minTokens {
			continue
		}
		//! A read refreshes a cached prefix for the longer of its TTL and the breakpoint's, as
		//! Anthropic's cache does: a 1h prefix read from a breakpoint marked 5m stays 1h. Stored
		//! again for 5m, a read 10 minutes later missed. The entry expired no later than its TTL
		//! from now, so the refresh never moves its expiry back.
		ttl := breakpoint.TTL
		if cached, ok := entries[breakpoint.Fingerprint]; ok {
			ttl = max(ttl, cached.TTL)
		}
		entries[breakpoint.Fingerprint] = promptCacheEntry{ExpiresAt: now.Add(ttl), TTL: ttl}
	}
}

func (t *promptCacheTracker) pruneExpiredLocked(now time.Time) {
	for accountID, entries := range t.entriesByAccount {
		for fingerprint, entry := range entries {
			if !entry.ExpiresAt.After(now) {
				delete(entries, fingerprint)
			}
		}
		if len(entries) == 0 {
			delete(t.entriesByAccount, accountID)
		}
	}
}

type cacheablePromptBlock struct {
	// Canonical is the text the block is fingerprinted by: its JSON, with a
	// cacheDataRef where it carried base64 inline. It is empty for a block that
	// counts but is not fingerprinted.
	Canonical string
	// Tokens is the block's share of the request estimate.
	Tokens       int
	TTL          time.Duration
	IsMessageEnd bool
}

//! Blocks used to count as their canonical JSON, keys and escapes included, so a text-only
//! Claude Code turn reported about a quarter more input and cache tokens than its estimate.

// newCacheablePromptBlock fingerprints value, a block the request estimate
// counts as tokens.
func newCacheablePromptBlock(value interface{}, tokens int, ttl time.Duration, isMessageEnd bool) cacheablePromptBlock {
	return cacheablePromptBlock{
		Canonical:    canonicalizeCacheValue(value),
		Tokens:       tokens,
		TTL:          ttl,
		IsMessageEnd: isMessageEnd,
	}
}

//! Inline base64 used to be fingerprinted and counted as text: a screenshot came
//! to about a million tokens, so cache usage reported millions of prompt tokens,
//! and building the profile took over half a second for ten.

// cacheDataRef stands where a prompt carried base64 inline: the fingerprint has
// the base64's SHA-256 there.
type cacheDataRef [sha256.Size]byte

// withInlineDataRefs returns a content block with refs where it carries base64
// inline, and its share of the request estimate (estimateClaudeValueTokens). An
// image block becomes the image the translator reads from it, in whichever
// shape, as Kiro is sent it: a format and its bytes. Any other block whose
// source is base64, such as a PDF document, keeps its shape. A tool result's
// content blocks are read the same way. Nothing else is: base64 in a tool's
// input or schema is JSON the model reads as text, and so the request estimate
// counts it.
func withInlineDataRefs(value interface{}) (interface{}, int) {
	block, ok := value.(map[string]interface{})
	if !ok {
		return value, estimateClaudeValueTokens(value)
	}
	switch blockType, _ := block["type"].(string); blockType {
	case "image", "image_url", "input_image":
		//! Each image is read once for its ref and its tokens. Read again for its tokens, ten
		//! screenshots took 60 ms to profile instead of 44 (BenchmarkClaudeScreenshotRequest).
		if img := extractImageFromClaudeBlock(block); img != nil {
			return map[string]interface{}{
				"type":   "image",
				"format": img.Format,
				"data":   cacheDataRef(sumString(img.Source.Bytes)),
			}, estimateImageDataTokens(img.Source.Bytes)
		}
	case "tool_result":
		items, ok := block["content"].([]interface{})
		if !ok {
			return block, estimateClaudeValueTokens(block)
		}
		content := make([]interface{}, len(items))
		tokens := 0
		for i, item := range items {
			var itemTokens int
			content[i], itemTokens = withInlineDataRefs(item)
			tokens += itemTokens
		}
		block = maps.Clone(block)
		block["content"] = content
		return block, tokens
	}
	tokens := estimateClaudeValueTokens(block)
	source, _ := block["source"].(map[string]interface{})
	data, ok := source["data"].(string)
	if sourceType, _ := source["type"].(string); !ok || sourceType != "base64" {
		return block, tokens
	}
	source = maps.Clone(source)
	source["data"] = cacheDataRef(sumString(data))
	block = maps.Clone(block)
	block["source"] = source
	return block, tokens
}

// sumString is sha256.Sum256 of s, fed through a small buffer instead of a
// copy of megabytes of base64.
func sumString(s string) (sum [sha256.Size]byte) {
	h := sha256.New()
	var chunk [32 << 10]byte
	for len(s) > 0 {
		n := copy(chunk[:], s)
		h.Write(chunk[:n])
		s = s[n:]
	}
	h.Sum(sum[:0])
	return sum
}

func flattenClaudeCacheBlocks(req *ClaudeRequest) []cacheablePromptBlock {
	blocks := make([]cacheablePromptBlock, 0)
	blocks = append(blocks, buildCachePreludeBlock(req))

	for toolIndex, tool := range req.Tools {
		toolValue := map[string]interface{}{
			"kind":         "tool",
			"tool_index":   toolIndex,
			"name":         tool.Name,
			"description":  tool.Description,
			"input_schema": tool.InputSchema,
		}
		blocks = append(blocks, newCacheablePromptBlock(stripCachePositionKeys(toolValue), estimateClaudeToolTokens(tool), normalizePromptCacheTTL(extractPromptCacheTTL(tool)), false))
	}

	appendSystemCacheBlocks(&blocks, req.System)

	for messageIndex, msg := range req.Messages {
		appendMessageCacheBlocks(&blocks, messageIndex, msg)
	}

	return blocks
}

func buildCachePreludeBlock(req *ClaudeRequest) cacheablePromptBlock {
	prelude := map[string]interface{}{
		"kind":        "request_prelude",
		"model":       req.Model,
		"tool_choice": req.ToolChoice,
	}
	//! The request estimate does not count the model or tool_choice.
	return newCacheablePromptBlock(prelude, 0, 0, false)
}

func appendSystemCacheBlocks(blocks *[]cacheablePromptBlock, system interface{}) {
	switch v := system.(type) {
	case string:
		appendSystemPromptBlock(blocks, 0, map[string]interface{}{"type": "text", "text": v})
	case []interface{}:
		for i, block := range v {
			appendSystemPromptBlock(blocks, i, block)
		}
	}
}

func appendSystemPromptBlock(blocks *[]cacheablePromptBlock, index int, block interface{}) {
	//! Billing headers drift per request and must not affect prompt-cache fingerprints; they
	//! still count, as the request estimate counts them. Only the system prompt's: a message
	//! block that starts like one is the user's text, and Kiro gets it.
	if isAnthropicBillingHeaderBlock(block) {
		*blocks = append(*blocks, cacheablePromptBlock{Tokens: estimateClaudeValueTokens(block)})
		return
	}
	appendPromptBlock(blocks, map[string]interface{}{
		"kind":         "system",
		"system_index": index,
		"block":        block,
	}, false)
}

func appendMessageCacheBlocks(blocks *[]cacheablePromptBlock, messageIndex int, msg ClaudeMessage) {
	role := msg.Role
	switch content := msg.Content.(type) {
	case string:
		appendPromptBlock(blocks, map[string]interface{}{
			"kind":          "message",
			"message_index": messageIndex,
			"role":          role,
			"block_index":   0,
			"block": map[string]interface{}{
				"type": "text",
				"text": content,
			},
		}, true)
	case []interface{}:
		lastIdx := len(content) - 1
		for blockIndex, block := range content {
			appendPromptBlock(blocks, map[string]interface{}{
				"kind":          "message",
				"message_index": messageIndex,
				"role":          role,
				"block_index":   blockIndex,
				"block":         block,
			}, blockIndex == lastIdx)
		}
	default:
		if content != nil {
			appendPromptBlock(blocks, map[string]interface{}{
				"kind":          "message",
				"message_index": messageIndex,
				"role":          role,
				"block_index":   0,
				"block":         content,
			}, true)
		}
	}
}

func appendPromptBlock(blocks *[]cacheablePromptBlock, wrapper map[string]interface{}, isMessageEnd bool) {
	blockValue := wrapper["block"]
	ttl := normalizePromptCacheTTL(extractPromptCacheTTL(blockValue))

	wrapper = stripCachePositionKeys(wrapper)
	block, tokens := withInlineDataRefs(blockValue)
	wrapper["block"] = block
	*blocks = append(*blocks, newCacheablePromptBlock(wrapper, tokens, ttl, isMessageEnd))
}

func stripCachePositionKeys(value map[string]interface{}) map[string]interface{} {
	cloned := make(map[string]interface{}, len(value))
	for key, item := range value {
		if isCachePositionKey(key) {
			continue
		}
		cloned[key] = item
	}
	return cloned
}

func isAnthropicBillingHeaderBlock(value interface{}) bool {
	blockMap, ok := value.(map[string]interface{})
	if !ok {
		return false
	}

	if t, ok := blockMap["type"].(string); ok && t != "" && t != "text" {
		return false
	}

	text, ok := blockMap["text"].(string)
	if !ok {
		return false
	}

	trimmed := strings.TrimLeft(text, " \t\r\n")
	return strings.HasPrefix(strings.ToLower(trimmed), "x-anthropic-billing-header:")
}

func extractPromptCacheTTL(value interface{}) time.Duration {
	block, ok := value.(map[string]interface{})
	if !ok {
		if raw, err := json.Marshal(value); err == nil {
			var decoded map[string]interface{}
			if json.Unmarshal(raw, &decoded) == nil {
				block = decoded
				ok = true
			}
		}
	}
	if !ok {
		return 0
	}

	rawCache, ok := block["cache_control"]
	if !ok {
		return 0
	}
	cacheControl, ok := rawCache.(map[string]interface{})
	if !ok {
		return 0
	}
	cacheType, _ := cacheControl["type"].(string)
	if !strings.EqualFold(cacheType, "ephemeral") {
		return 0
	}

	if ttl, ok := parsePromptCacheTTLValue(cacheControl["ttl"]); ok {
		return ttl
	}
	return defaultPromptCacheTTL
}

func parsePromptCacheTTLValue(value interface{}) (time.Duration, bool) {
	switch v := value.(type) {
	case string:
		trimmed := strings.TrimSpace(strings.ToLower(v))
		if trimmed == "" {
			return 0, false
		}
		if d, err := time.ParseDuration(trimmed); err == nil {
			return d, true
		}
		if seconds, err := strconv.Atoi(trimmed); err == nil {
			return time.Duration(seconds) * time.Second, true
		}
	case json.Number:
		if seconds, err := v.Float64(); err == nil && seconds > 0 {
			return time.Duration(seconds) * time.Second, true
		}
	case float64:
		if v > 0 {
			return time.Duration(v) * time.Second, true
		}
	case int:
		if v > 0 {
			return time.Duration(v) * time.Second, true
		}
	case int64:
		if v > 0 {
			return time.Duration(v) * time.Second, true
		}
	}
	return 0, false
}

func normalizePromptCacheTTL(ttl time.Duration) time.Duration {
	if ttl <= 0 {
		return 0
	}
	if ttl > time.Hour {
		return time.Hour
	}
	if ttl > defaultPromptCacheTTL {
		return time.Hour
	}
	return defaultPromptCacheTTL
}

func computePromptCacheTTLBreakdownLimited(profile *promptCacheProfile, matchedTokens, creation int) (int, int) {
	if profile == nil || len(profile.Breakpoints) == 0 {
		return 0, 0
	}

	cache5m := 0
	cache1h := 0
	previous := matchedTokens
	for _, breakpoint := range profile.Breakpoints {
		current := minInt(breakpoint.CumulativeTokens, minInt(profile.TotalInputTokens, matchedTokens+creation))
		if current <= previous {
			continue
		}
		delta := current - previous
		if breakpoint.TTL >= time.Hour {
			cache1h += delta
		} else {
			cache5m += delta
		}
		previous = current
	}
	return cache5m, cache1h
}

//! Claude Code keeps message_start's input_tokens when message_delta reports 0
//! (`o.input_tokens>0?o.input_tokens:e.input_tokens`). A Kiro count at or below the cache
//! split message_start sent made message_delta report 0, and the client added
//! message_start's uncached estimate to the split: 942 tokens on a 5335-token split.

// billedClaudeInputTokens is the input_tokens a Claude response reports beside its cache
// split: the rest of inputTokens, and at least 1 when there is a split.
func billedClaudeInputTokens(inputTokens int, usage promptCacheUsage) int {
	cached := usage.CacheCreationInputTokens + usage.CacheReadInputTokens
	if cached == 0 {
		return maxInt(inputTokens, 0)
	}
	return maxInt(inputTokens-cached, 1)
}

// reportedClaudeInputTokens is the prompt a Claude response reports: input_tokens and the
// cache split. It is inputTokens, or the split and 1 when the split covers inputTokens.
func reportedClaudeInputTokens(inputTokens int, usage promptCacheUsage) int {
	return billedClaudeInputTokens(inputTokens, usage) + usage.CacheCreationInputTokens + usage.CacheReadInputTokens
}

func buildClaudeUsageMap(inputTokens, outputTokens int, usage promptCacheUsage, includeCache bool) map[string]interface{} {
	result := map[string]interface{}{
		"input_tokens":  billedClaudeInputTokens(inputTokens, usage),
		"output_tokens": outputTokens,
	}
	if !includeCache {
		return result
	}
	result["cache_creation_input_tokens"] = usage.CacheCreationInputTokens
	result["cache_read_input_tokens"] = usage.CacheReadInputTokens
	result["cache_creation"] = map[string]int{
		"ephemeral_5m_input_tokens": usage.CacheCreation5mInputTokens,
		"ephemeral_1h_input_tokens": usage.CacheCreation1hInputTokens,
	}
	return result
}

func canonicalizeCacheValue(value interface{}) string {
	var buf bytes.Buffer
	writeCanonicalJSON(&buf, value)
	return buf.String()
}

// writeCanonicalJSON writes value as JSON with sorted keys and no cache_control,
// and its refs as their SHA-256.
func writeCanonicalJSON(buf *bytes.Buffer, value interface{}) {
	switch v := value.(type) {
	case cacheDataRef:
		//! Written bare, which no JSON value is, so no block a client sends writes
		//! the same text as one whose base64 was left out.
		fmt.Fprintf(buf, "sha256:%x", v[:])
	case nil:
		buf.WriteString("null")
	case string:
		encoded, _ := json.Marshal(v)
		buf.Write(encoded)
	case bool:
		if v {
			buf.WriteString("true")
		} else {
			buf.WriteString("false")
		}
	case float64, float32, int, int8, int16, int32, int64, uint, uint8, uint16, uint32, uint64, json.Number:
		encoded, _ := json.Marshal(v)
		buf.Write(encoded)
	case []interface{}:
		buf.WriteByte('[')
		for i, item := range v {
			if i > 0 {
				buf.WriteByte(',')
			}
			writeCanonicalJSON(buf, item)
		}
		buf.WriteByte(']')
	case map[string]interface{}:
		buf.WriteByte('{')
		keys := make([]string, 0, len(v))
		for key := range v {
			if key == "cache_control" {
				continue
			}
			keys = append(keys, key)
		}
		sort.Strings(keys)
		for i, key := range keys {
			if i > 0 {
				buf.WriteByte(',')
			}
			encoded, _ := json.Marshal(key)
			buf.Write(encoded)
			buf.WriteByte(':')
			writeCanonicalJSON(buf, v[key])
		}
		buf.WriteByte('}')
	default:
		encoded, _ := json.Marshal(v)
		buf.Write(encoded)
	}
}

func isCachePositionKey(key string) bool {
	switch key {
	case "tool_index", "system_index", "message_index", "block_index":
		return true
	default:
		return false
	}
}

func writeHashChunk(hasher hashWriter, chunk string) {
	length := strconv.Itoa(len(chunk))
	hasher.Write([]byte(length))
	hasher.Write([]byte{0})
	hasher.Write([]byte(chunk))
	hasher.Write([]byte{0})
}

type hashWriter interface {
	Write([]byte) (int, error)
	Sum([]byte) []byte
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}
