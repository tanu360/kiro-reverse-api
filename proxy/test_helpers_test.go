package proxy

import (
	"context"
	"io"
	"kiro-proxy/config"
	"kiro-proxy/proxypool"
	"net/http"
	"time"
)

// count returns the account's requests finished in (nowUnix-60, nowUnix].
func (t *accountRateTracker) count(accountID string, nowUnix int64) int {
	t.mu.Lock()
	defer t.mu.Unlock()
	return countRateRing(t.rings[accountID], nowUnix)
}

func validateClaudeThinkingConfig(thinking *ClaudeThinkingConfig, maxTokens int) string {
	return validateClaudeThinkingBudget(thinking, maxTokens, false)
}

// resizeKiroImage replaces img's bytes and format with a smaller encoding when the
// image is over a limit. It reports whether img changed. An image that cannot be
// decoded, or whose re-encode would not help, is left untouched.
func resizeKiroImage(img *KiroImage, lim imageResizeLimits) bool {
	return resizeImage(img, lim, newResizeAllowance())
}

func (c *resizeLRU) reset() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.order.Init()
	clear(c.items)
	c.used = 0
}

func GetClientForProxy(proxyURL string) *http.Client {
	if c, ok := poolClientFor(proxyURL, true); ok {
		return c
	}
	return outboundStreamClient(proxyURL)
}

// ResolveAccountProxyURL is the account's route: its own proxy, then the
// proxy pool, then the global proxy, then direct ("").
func ResolveAccountProxyURL(account *config.Account) string {
	return proxypool.Default().Resolve(account).URL
}

func parseEventStream(body io.Reader, callback *KiroStreamCallback) error {
	_, err := parseEventStreamTracked(body, callback)
	return err
}

func parseEventStreamTracked(body io.Reader, callback *KiroStreamCallback) (emitted bool, err error) {
	return consumeKiroEvents(eventStreamSource(body), callback)
}

func listAvailableProfiles(ctx context.Context, account *config.Account, region string) (string, error) {
	profiles, err := listKiroProfiles(ctx, account, region, true)
	if err != nil {
		return "", err
	}
	return profiles[0].ARN, nil
}

func regionalizeURLForProfile(rawURL string, account *config.Account, profileArn string) string {
	return regionalizeURLForRegion(rawURL, kiroRegionForProfile(account, profileArn))
}

// addAccountLocked is saveAccountLocked for a caller that needs only the error.
func (f *microsoftFlows) addAccountLocked(sessionID string, account config.Account) error {
	_, _, err := f.saveAccountLocked(sessionID, account)
	return err
}

func (h *Handler) writeMicrosoftAdded(w http.ResponseWriter, account config.Account, warning microsoftWarning) {
	h.writeMicrosoftSaved(w, account, warning, false)
}

func (s *observeStore) RecordRequest(accountID, email, model string, inTokens, outTokens int, credits float64, success bool, status int, message string) {
	s.RecordRequestWithAPIKey(accountID, "", "", email, model, inTokens, outTokens, credits, success, status, message)
}

func (s *observeStore) RecordRequestWithAPIKey(accountID, apiKeyID, apiKey, email, model string, inTokens, outTokens int, credits float64, success bool, status int, message string) {
	s.RecordTracedRequest(nil, accountID, apiKeyID, apiKey, email, model, inTokens, outTokens, credits, success, status, message)
}

func (s *observeStore) Heatmap(windowMin int) HeatmapResponse {
	return s.HeatmapWith(HeatmapOptions{WindowMin: windowMin})
}

func queryPersistedRequests(q requestQuery) (requestPage, error) {
	return queryPersistedRequestsContext(context.Background(), q)
}

// LoadFromDB rebuilds the store from SQLite: the last day of minute rings, the
// model mix and the recent request and error lists. It replaces what the store
// held, so calling it twice counts nothing twice.
func (s *observeStore) LoadFromDB() error {
	warmup, err := s.loadWindowFromDB()
	if err != nil {
		return err
	}
	return warmup.run()
}

// validateJSONSchema checks a value decoded with UseNumber against the common JSON Schema
// keywords: type, properties, required, enum, const, items, prefixItems, additionalProperties,
// anyOf, oneOf, allOf and local $ref. Other keywords are ignored. additionalProperties:false is
// enforced only when strict. It returns at most maxSchemaErrors problems.
func validateJSONSchema(value interface{}, schema map[string]interface{}, strict bool) []string {
	steps := maxSchemaSteps
	errs, _ := validateJSONSchemaWithin(value, schema, strict, &steps)
	return errs
}

func resetStructuredToolHistoryRejection() {
	structuredToolHistoryRejectedAt.Store(0)
}

func (l *adminGuessLimiter) allow(host string, now time.Time) time.Duration {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.allowLocked(host, now)
}
