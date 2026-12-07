package proxy

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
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
		writeHashChunk(hasher, block.Canonical)
		for _, sum := range block.DataSums {
			hasher.Write(sum[:])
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
	hasher := sha256.New()
	cumulativeTokens := 0
	appendStableBlock := func(value interface{}) {
		canonical := canonicalizeCacheValue(value)
		writeHashChunk(hasher, canonical)
		cumulativeTokens += estimateApproxTokens(canonical)
	}
	appendStableBlock(stable)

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
		message, inline := historyWithoutInlineData(historyMessage)
		appendStableBlock(message)
		for _, sum := range inline.sums {
			hasher.Write(sum[:])
		}
		cumulativeTokens += inline.tokens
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
// documents left out of its text and collected instead. An image counts as
// estimateImageDataTokens, as in the request estimate; a document as its base64
// text, as the request estimate counts a file sent without text.
func historyWithoutInlineData(msg KiroHistoryMessage) (KiroHistoryMessage, cacheInlineData) {
	var inline cacheInlineData
	user := msg.UserInputMessage
	if user == nil || len(user.Images)+len(user.Documents) == 0 {
		return msg, inline
	}
	stripped := *user
	stripped.Images = make([]KiroImage, len(user.Images))
	for i, img := range user.Images {
		inline.add(img.Source.Bytes, estimateImageDataTokens(img.Source.Bytes))
		stripped.Images[i].Format = img.Format
	}
	stripped.Documents = make([]KiroDocument, len(user.Documents))
	for i, doc := range user.Documents {
		inline.add(doc.Source.Bytes, estimateApproxTokens(doc.Source.Bytes))
		stripped.Documents[i] = KiroDocument{Format: doc.Format, Name: doc.Name}
	}
	msg.UserInputMessage = &stripped
	return msg, inline
}

func (t *promptCacheTracker) Compute(accountID string, profile *promptCacheProfile) promptCacheUsage {
	if t == nil || profile == nil || len(profile.Breakpoints) == 0 || accountID == "" {
		return promptCacheUsage{}
	}

	minTokens := minCacheableTokensForModel(profile.Model)
	last := profile.Breakpoints[len(profile.Breakpoints)-1]
	lastTokens := minInt(last.CumulativeTokens, profile.TotalInputTokens)
	now := time.Now()

	t.mu.Lock()
	defer t.mu.Unlock()
	t.pruneExpiredLocked(now)

	entries := t.entriesByAccount[accountID]
	if len(entries) == 0 {

		effectiveCreation := lastTokens
		if effectiveCreation < minTokens {
			effectiveCreation = 0
		}
		cache5m, cache1h := computePromptCacheTTLBreakdownLimited(profile, 0, effectiveCreation)
		return promptCacheUsage{
			CacheCreationInputTokens:   effectiveCreation,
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
		entry, ok := entries[breakpoint.Fingerprint]
		if !ok || entry.ExpiresAt.Before(now) {
			continue
		}
		entry.ExpiresAt = now.Add(entry.TTL)
		entries[breakpoint.Fingerprint] = entry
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
		entries[breakpoint.Fingerprint] = promptCacheEntry{
			ExpiresAt: now.Add(breakpoint.TTL),
			TTL:       breakpoint.TTL,
		}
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
	// Canonical is the block's JSON without the base64 it carries inline, whose
	// SHA-256 sums follow it in the fingerprint as DataSums.
	Canonical    string
	DataSums     [][sha256.Size]byte
	Tokens       int
	TTL          time.Duration
	IsMessageEnd bool
}

func newCacheablePromptBlock(value interface{}, ttl time.Duration, isMessageEnd bool) cacheablePromptBlock {
	var buf bytes.Buffer
	var inline cacheInlineData
	writeCanonicalJSON(&buf, value, &inline)
	canonical := buf.String()
	return cacheablePromptBlock{
		Canonical:    canonical,
		DataSums:     inline.sums,
		Tokens:       estimateApproxTokens(canonical) + inline.tokens,
		TTL:          ttl,
		IsMessageEnd: isMessageEnd,
	}
}

//! Inline base64 used to be fingerprinted and counted as text: a screenshot came
//! to about a million tokens, so cache usage reported millions of prompt tokens,
//! and building the profile took over half a second for ten.

// cacheInlineData collects the base64 that a prompt's text leaves out: each
// payload is fingerprinted by its SHA-256 and counted as the request estimate
// counts it.
type cacheInlineData struct {
	sums   [][sha256.Size]byte
	tokens int
}

func (c *cacheInlineData) add(data string, tokens int) {
	c.sums = append(c.sums, sumString(data))
	c.tokens += tokens
}

// take returns block without its base64 when it carries one inline: an image,
// or any block whose source is base64, such as a PDF document.
func (c *cacheInlineData) take(block map[string]interface{}) (map[string]interface{}, bool) {
	source, _ := block["source"].(map[string]interface{})
	data, ok := source["data"].(string)
	if !ok {
		return nil, false
	}
	blockType, _ := block["type"].(string)
	sourceType, _ := source["type"].(string)
	switch {
	case blockType == "image":
		c.add(data, estimateImageDataTokens(data))
	case sourceType == "base64":
		//! Documents have no estimate of their own: the request estimate counts
		//! their JSON, base64 included, as text, and so does the profile.
		c.add(data, estimateClaudeValueTokens(block))
	default:
		return nil, false
	}
	source = maps.Clone(source)
	delete(source, "data")
	block = maps.Clone(block)
	block["source"] = source
	return block, true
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
		blocks = append(blocks, newCacheablePromptBlock(stripCachePositionKeys(toolValue), normalizePromptCacheTTL(extractPromptCacheTTL(tool)), false))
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
	return newCacheablePromptBlock(prelude, 0, false)
}

func appendSystemCacheBlocks(blocks *[]cacheablePromptBlock, system interface{}) {
	switch v := system.(type) {
	case string:
		appendPromptBlock(blocks, map[string]interface{}{
			"kind":         "system",
			"system_index": 0,
			"block": map[string]interface{}{
				"type": "text",
				"text": v,
			},
		}, false)
	case []interface{}:
		for i, block := range v {
			appendPromptBlock(blocks, map[string]interface{}{
				"kind":         "system",
				"system_index": i,
				"block":        block,
			}, false)
		}
	case []string:
		for i, block := range v {
			appendPromptBlock(blocks, map[string]interface{}{
				"kind":         "system",
				"system_index": i,
				"block": map[string]interface{}{
					"type": "text",
					"text": block,
				},
			}, false)
		}
	}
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

	//! Billing headers drift per request and must not affect prompt-cache fingerprints.
	if isAnthropicBillingHeaderBlock(blockValue) {
		return
	}

	*blocks = append(*blocks, newCacheablePromptBlock(stripCachePositionKeys(wrapper), ttl, isMessageEnd))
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

func billedClaudeInputTokens(inputTokens int, usage promptCacheUsage) int {
	return maxInt(inputTokens-usage.CacheCreationInputTokens-usage.CacheReadInputTokens, 0)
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
	writeCanonicalJSON(&buf, value, nil)
	return buf.String()
}

// writeCanonicalJSON writes value as JSON with sorted keys and no cache_control.
// Given inline, it leaves inline base64 out of the text and collects it there.
func writeCanonicalJSON(buf *bytes.Buffer, value interface{}, inline *cacheInlineData) {
	switch v := value.(type) {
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
			writeCanonicalJSON(buf, item, inline)
		}
		buf.WriteByte(']')
	case map[string]interface{}:
		if inline != nil {
			if block, ok := inline.take(v); ok {
				v = block
			}
		}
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
			writeCanonicalJSON(buf, v[key], inline)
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
