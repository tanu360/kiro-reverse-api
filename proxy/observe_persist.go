package proxy

import (
	"context"
	"database/sql"
	"kiro-proxy/textfmt"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"kiro-proxy/db"
	"kiro-proxy/logger"
)

// persistRequestRecord writes one request row and returns its id.
func persistRequestRecord(rec requestRecord) (int64, error) {
	d, err := db.Get()
	if err != nil {
		return 0, err
	}
	success := 0
	if rec.Success {
		success = 1
	}
	res, err := d.Exec(`INSERT INTO requests
(ts, account_id, api_key_id, api_key, email, model, in_tokens, out_tokens, total_tokens, credits, success, status, message, endpoint, duration_ms, error_type, cache_read_tokens, cache_write_tokens, attempts_json, request_id, api_key_hash, conversation_id, replay_of, client, stop_reason, effort, effort_sent, refused_model)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		rec.TS, rec.AccountID, rec.APIKeyID, rec.APIKey, rec.Email, rec.Model, rec.InTokens, rec.OutTokens, rec.TotalTokens,
		rec.Credits, success, rec.Status, rec.Message, rec.Endpoint, rec.DurationMs, rec.ErrorType, rec.CacheRead, rec.CacheWrite, encodeAttempts(rec.Attempts), rec.RequestID, rec.APIKeyHash,
		rec.ConversationID, rec.ReplayOf, rec.Client, rec.StopReason, rec.Effort, rec.EffortSent, rec.RefusedModel)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

// addPersistedRequestCredits adds credits billed after a request was logged to its row.
func addPersistedRequestCredits(id int64, credits float64) error {
	d, err := db.Get()
	if err != nil {
		return err
	}
	_, err = d.Exec(`UPDATE requests SET credits = credits + ? WHERE id = ?`, credits, id)
	requestLogChanged()
	return err
}

func persistErrorRecord(rec errorRecord) error {
	d, err := db.Get()
	if err != nil {
		return err
	}
	_, err = d.Exec(`INSERT INTO errors
(ts, account_id, email, model, status, message)
VALUES (?, ?, ?, ?, ?, ?)`,
		rec.TS, rec.AccountID, rec.Email, rec.Model, rec.Status, rec.Message)
	return err
}

type persistedRequestStats struct {
	TotalRequests    int64
	SuccessRequests  int64
	FailedRequests   int64
	TotalTokens      int64
	TotalCredits     float64
	SuccessTokens    int64
	SuccessInTokens  int64
	SuccessOutTokens int64
	SuccessCredits   float64
	TotalErrorEvents int64
}

func (s *persistedRequestStats) add(o persistedRequestStats) {
	s.TotalRequests += o.TotalRequests
	s.SuccessRequests += o.SuccessRequests
	s.FailedRequests += o.FailedRequests
	s.TotalTokens += o.TotalTokens
	s.TotalCredits += o.TotalCredits
	s.SuccessTokens += o.SuccessTokens
	s.SuccessInTokens += o.SuccessInTokens
	s.SuccessOutTokens += o.SuccessOutTokens
	s.SuccessCredits += o.SuccessCredits
	s.TotalErrorEvents += o.TotalErrorEvents
}

// requestStatsSums sums the requests rows its FROM clause selects, in persistedRequestStats order.
const requestStatsSums = `COUNT(*) AS total,
COALESCE(SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END), 0) AS ok,
COALESCE(SUM(CASE WHEN success = 0 THEN 1 ELSE 0 END), 0) AS failed,
COALESCE(SUM(total_tokens), 0) AS tokens,
COALESCE(SUM(credits), 0) AS credits,
COALESCE(SUM(CASE WHEN success = 1 THEN total_tokens ELSE 0 END), 0) AS ok_tokens,
COALESCE(SUM(CASE WHEN success = 1 THEN in_tokens ELSE 0 END), 0) AS ok_in,
COALESCE(SUM(CASE WHEN success = 1 THEN out_tokens ELSE 0 END), 0) AS ok_out,
COALESCE(SUM(CASE WHEN success = 1 THEN credits ELSE 0 END), 0) AS ok_credits`

// requestStatsCache keeps the all-time totals and the newest request and error ids they
// include. /status asks every 10 seconds from each open admin page; summing the whole log
// each time held the database's one connection, and so request logging, for a scan of it.
// The cache adds only the rows logged since, and sums everything again after any other
// change (requestLogChanged), on a new database handle, and once a minute regardless.
var requestStatsCache struct {
	mu sync.Mutex
	//! Holding the handle keeps it from being freed, so a new handle never reuses its address.
	db           *sql.DB
	gen          uint64
	at           time.Time
	maxRequestID int64
	maxErrorID   int64
	stats        persistedRequestStats
}

// requestStatsMaxAge bounds how long the cached totals go without a full sum, so a change
// to logged rows that does not call requestLogChanged is still counted within it.
const requestStatsMaxAge = time.Minute

var requestLogGen atomic.Uint64

// requestLogChanged says logged rows changed other than by a new row: late credits, a
// prune, a reset. Call it after the change is committed.
func requestLogChanged() {
	requestLogGen.Add(1)
}

func queryPersistedRequestStats() (persistedRequestStats, error) {
	d, err := db.Read()
	if err != nil {
		return persistedRequestStats{}, err
	}
	c := &requestStatsCache
	c.mu.Lock()
	defer c.mu.Unlock()
	//! Read before the sums: a change committed while they run moves it on, and the next call sums again.
	gen := requestLogGen.Load()
	if c.db == d && c.gen == gen && time.Since(c.at) < requestStatsMaxAge {
		var delta persistedRequestStats
		var maxRequestID, maxErrorID int64
		//! One statement, so the rows it adds and the ids it moves to are the same snapshot.
		err := d.QueryRow(`SELECT r.total, r.ok, r.failed, r.tokens, r.credits, r.ok_tokens, r.ok_in, r.ok_out, r.ok_credits,
e.total, r.max_id, e.max_id
FROM (SELECT `+requestStatsSums+`, COALESCE(MAX(id), ?) AS max_id FROM requests WHERE id > ?) r,
(SELECT COUNT(*) AS total, COALESCE(MAX(id), ?) AS max_id FROM errors WHERE id > ?) e`,
			c.maxRequestID, c.maxRequestID, c.maxErrorID, c.maxErrorID).Scan(
			&delta.TotalRequests,
			&delta.SuccessRequests,
			&delta.FailedRequests,
			&delta.TotalTokens,
			&delta.TotalCredits,
			&delta.SuccessTokens,
			&delta.SuccessInTokens,
			&delta.SuccessOutTokens,
			&delta.SuccessCredits,
			&delta.TotalErrorEvents,
			&maxRequestID,
			&maxErrorID,
		)
		if err != nil {
			return persistedRequestStats{}, err
		}
		c.stats.add(delta)
		c.maxRequestID, c.maxErrorID = maxRequestID, maxErrorID
		return c.stats, nil
	}

	//! One statement over the logs and the rollups of the rows log retention
	//! pruned: it reads one snapshot, so a prune between two reads can neither
	//! count a row twice nor miss it.
	var stats persistedRequestStats
	var maxRequestID, maxErrorID int64
	err = d.QueryRow(`SELECT
r.total + a.total,
r.ok + a.ok,
r.failed + a.failed,
r.tokens + a.tokens,
r.credits + a.credits,
r.ok_tokens + a.ok_tokens,
r.ok_in + a.ok_in,
r.ok_out + a.ok_out,
r.ok_credits + a.ok_credits,
(SELECT COUNT(*) FROM errors) + (SELECT COALESCE(SUM(error_count), 0) FROM error_rollup),
(SELECT COALESCE(MAX(id), 0) FROM requests),
(SELECT COALESCE(MAX(id), 0) FROM errors)
FROM (SELECT `+requestStatsSums+`
FROM requests) r, (SELECT
COALESCE(SUM(request_count), 0) AS total,
COALESCE(SUM(CASE WHEN success = 1 THEN request_count ELSE 0 END), 0) AS ok,
COALESCE(SUM(CASE WHEN success = 0 THEN request_count ELSE 0 END), 0) AS failed,
COALESCE(SUM(total_tokens), 0) AS tokens,
COALESCE(SUM(credits), 0) AS credits,
COALESCE(SUM(CASE WHEN success = 1 THEN total_tokens ELSE 0 END), 0) AS ok_tokens,
COALESCE(SUM(CASE WHEN success = 1 THEN in_tokens ELSE 0 END), 0) AS ok_in,
COALESCE(SUM(CASE WHEN success = 1 THEN out_tokens ELSE 0 END), 0) AS ok_out,
COALESCE(SUM(CASE WHEN success = 1 THEN credits ELSE 0 END), 0) AS ok_credits
FROM request_rollup) a`).Scan(
		&stats.TotalRequests,
		&stats.SuccessRequests,
		&stats.FailedRequests,
		&stats.TotalTokens,
		&stats.TotalCredits,
		&stats.SuccessTokens,
		&stats.SuccessInTokens,
		&stats.SuccessOutTokens,
		&stats.SuccessCredits,
		&stats.TotalErrorEvents,
		&maxRequestID,
		&maxErrorID,
	)
	if err != nil {
		c.db = nil
		return stats, err
	}
	c.db, c.gen, c.at = d, gen, time.Now()
	c.maxRequestID, c.maxErrorID, c.stats = maxRequestID, maxErrorID, stats
	return stats, nil
}

func enqueuePersistRequestRecord(rec requestRecord) int64 {
	id, err := persistRequestRecord(rec)
	if err != nil {
		logger.Warnf("[Observe] Persist request failed: %v", err)
		return 0
	}
	return id
}

// requestColumns is the SELECT list scanRequestRow reads, in its order.
const requestColumns = `id, ts, account_id, api_key_id, api_key, email, model, in_tokens, out_tokens, total_tokens, credits, success, status, message, endpoint, duration_ms, error_type, cache_read_tokens, cache_write_tokens, attempts_json, request_id, api_key_hash, conversation_id, replay_of, client, stop_reason, effort, effort_sent, refused_model, EXISTS(SELECT 1 FROM request_bodies b WHERE b.request_id = requests.id)`

type rowScanner interface{ Scan(dest ...any) error }

// scanRequestRow reads one requestColumns row into a record the API can send.
func scanRequestRow(rows rowScanner) (requestRecord, error) {
	var rec requestRecord
	var success, hasBody int
	var attemptsJSON string
	if err := rows.Scan(&rec.ID, &rec.TS, &rec.AccountID, &rec.APIKeyID, &rec.APIKey, &rec.Email, &rec.Model, &rec.InTokens, &rec.OutTokens, &rec.TotalTokens, &rec.Credits, &success, &rec.Status, &rec.Message, &rec.Endpoint, &rec.DurationMs, &rec.ErrorType, &rec.CacheRead, &rec.CacheWrite, &attemptsJSON, &rec.RequestID, &rec.APIKeyHash, &rec.ConversationID, &rec.ReplayOf, &rec.Client, &rec.StopReason, &rec.Effort, &rec.EffortSent, &rec.RefusedModel, &hasBody); err != nil {
		return rec, err
	}
	rec.Success = success == 1
	rec.HasBody = hasBody == 1
	rec.APIKeyMasked = requestAPIKeyMasked(rec.APIKeyID, rec.APIKey)
	rec.Attempts = decodeAttempts(attemptsJSON)
	tidyLoggedProxyFailures(&rec)
	return rec, nil
}

func escapeSQLLike(s string) string {
	var b strings.Builder
	for _, r := range s {
		if r == '%' || r == '_' || r == '\\' {
			b.WriteByte('\\')
		}
		b.WriteRune(r)
	}
	return b.String()
}

// requestSortColumns is each sort's ORDER BY expression.
var requestSortColumns = map[string]string{
	"time":     "ts",
	"status":   "success",
	"account":  "LOWER(email || account_id)",
	"api_key":  "LOWER(api_key || api_key_id)",
	"model":    "model",
	"tokens":   "total_tokens",
	"credits":  "credits",
	"duration": "duration_ms",
}

func queryPersistedRequests(q requestQuery) (requestPage, error) {
	return queryPersistedRequestsContext(context.Background(), q)
}

// queryPersistedRequestsContext reads one page of the request log. Ending ctx (the client
// went away) stops its queries, so an abandoned search does not keep the database busy.
func queryPersistedRequestsContext(ctx context.Context, q requestQuery) (requestPage, error) {
	q = normalizeRequestQuery(q)
	d, err := db.Read()
	if err != nil {
		return requestPage{}, err
	}

	var where []string
	var args []interface{}
	switch q.Status {
	case "success":
		where = append(where, "success = 1")
	case "failed":
		where = append(where, "success = 0")
	case "refused":
		where = append(where, "stop_reason = 'refusal'")
	}
	if q.ErrorType != "" {
		where = append(where, "error_type = ?")
		args = append(args, q.ErrorType)
	}
	if q.Conversation != "" {
		where = append(where, "conversation_id = ?")
		args = append(args, q.Conversation)
	}
	if q.APIKeyID != "" {
		where = append(where, "api_key_id = ?")
		args = append(args, q.APIKeyID)
	}
	if q.Search != "" {
		like := "%" + escapeSQLLike(q.Search) + "%"
		keyClause, keyArgs := newRequestKeySearch(q.Search).sql()
		where = append(where, "(email LIKE ? ESCAPE '\\' OR account_id LIKE ? ESCAPE '\\' OR api_key_id LIKE ? ESCAPE '\\' OR api_key LIKE ? ESCAPE '\\' OR model LIKE ? ESCAPE '\\' OR message LIKE ? ESCAPE '\\' OR endpoint LIKE ? ESCAPE '\\' OR error_type LIKE ? ESCAPE '\\' OR request_id LIKE ? ESCAPE '\\'"+keyClause+")")
		args = append(args, like, like, like, like, like, like, like, like, like)
		args = append(args, keyArgs...)
	}
	whereSQL := ""
	if len(where) > 0 {
		whereSQL = " WHERE " + strings.Join(where, " AND ")
	}

	orderBy := requestSortColumns[q.Sort]
	if orderBy == "" {
		orderBy = "ts"
	}
	order := "DESC"
	if q.Order == "asc" {
		order = "ASC"
	}
	orderSQL := ` ORDER BY ` + orderBy + ` ` + order + `, id ` + order
	offset := (q.Page - 1) * q.PageSize

	queryArgs := append([]interface{}{}, args...)
	queryArgs = append(queryArgs, q.PageSize, offset)
	//! The inner query picks the page's row ids and the outer one reads only those rows. A sort
	//! SQLite has no index for keeps every candidate row in its sorter until the last one is in,
	//! so sorting whole rows (every column, the body lookup) cost several times sorting ids.
	rows, err := d.QueryContext(ctx, `SELECT `+requestColumns+`
FROM requests WHERE id IN (SELECT id FROM requests`+whereSQL+orderSQL+` LIMIT ? OFFSET ?)`+orderSQL, queryArgs...)
	if err != nil {
		return requestPage{}, err
	}
	defer rows.Close()

	requests := make([]requestRecord, 0, q.PageSize)
	for rows.Next() {
		rec, err := scanRequestRow(rows)
		if err != nil {
			return requestPage{}, err
		}
		requests = append(requests, rec)
	}
	if err := rows.Err(); err != nil {
		return requestPage{}, err
	}
	rows.Close()

	//! A page that is not full ends the list, so it gives the total without a second scan
	//! of the log (a search that matches little would otherwise read the whole log twice).
	total := offset + len(requests)
	if n := len(requests); n == q.PageSize || (n == 0 && offset > 0) {
		if err := d.QueryRowContext(ctx, "SELECT COUNT(*) FROM requests"+whereSQL, args...).Scan(&total); err != nil {
			return requestPage{}, err
		}
	}

	return requestPage{
		Requests:   requests,
		Total:      total,
		Page:       q.Page,
		PageSize:   q.PageSize,
		Sort:       q.Sort,
		Order:      q.Order,
		Persistent: true,
	}, nil
}

func loadRecentRequestsFromDB(limit int) ([]requestRecord, error) {
	d, err := db.Get()
	if err != nil {
		return nil, err
	}
	rows, err := d.Query(`SELECT `+requestColumns+`
FROM requests ORDER BY ts DESC, id DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []requestRecord
	for rows.Next() {
		rec, err := scanRequestRow(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, rec)
	}
	return out, rows.Err()
}

func loadRecentErrorsFromDB(limit int) ([]errorRecord, error) {
	d, err := db.Get()
	if err != nil {
		return nil, err
	}
	rows, err := d.Query(`SELECT ts, account_id, email, model, status, message
FROM errors ORDER BY ts DESC, id DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []errorRecord
	for rows.Next() {
		var rec errorRecord
		var email, model, message sql.NullString
		if err := rows.Scan(&rec.TS, &rec.AccountID, &email, &model, &rec.Status, &message); err != nil {
			return nil, err
		}
		rec.Email = email.String
		rec.Model = model.String
		rec.Message = message.String
		out = append(out, rec)
	}
	return out, rows.Err()
}

// minuteRow is one minute of one account's traffic, summed from SQLite.
type minuteRow struct {
	minute    int64
	accountID string
	bucket    minuteBucket
}

// loadMinuteRowsFromDB sums the requests and retries (the errors table holds
// one row per failed upstream attempt) of every minute from sinceMin on, per
// account. The ts index keeps both scans to the window.
func loadMinuteRowsFromDB(sinceMin int64) ([]minuteRow, error) {
	d, err := db.Get()
	if err != nil {
		return nil, err
	}
	rows, err := d.Query(`SELECT ts/60 AS m, account_id, COUNT(*),
COALESCE(SUM(CASE WHEN success = 0 THEN 1 ELSE 0 END), 0),
COALESCE(SUM(in_tokens), 0), COALESCE(SUM(out_tokens), 0),
COALESCE(SUM(cache_read_tokens), 0), COALESCE(SUM(cache_write_tokens), 0),
COALESCE(SUM(credits), 0)
FROM requests WHERE ts >= ? GROUP BY m, account_id`, sinceMin*60)
	if err != nil {
		return nil, err
	}
	var out []minuteRow
	for rows.Next() {
		var r minuteRow
		b := &r.bucket
		if err := rows.Scan(&r.minute, &r.accountID, &b.Reqs, &b.Failures, &b.InTokens, &b.OutTokens, &b.CacheReadTokens, &b.CacheWriteTokens, &b.Credits); err != nil {
			rows.Close()
			return nil, err
		}
		b.Successes = b.Reqs - b.Failures
		out = append(out, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	rows, err = d.Query(`SELECT ts/60 AS m, account_id, COUNT(*) FROM errors WHERE ts >= ? GROUP BY m, account_id`, sinceMin*60)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var r minuteRow
		if err := rows.Scan(&r.minute, &r.accountID, &r.bucket.Retries); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// loadModelStatsFromDB sums the logged requests and retries per model, up to
// and including the given row ids, so the model mix covers everything since
// the last stats reset. Rows without an account (rejected before one was
// tried) carry whatever model the client sent and are left out. The rows log
// retention pruned count from the rollups; each sum is one statement, so a
// prune running meanwhile moves rows from one side to the other unseen.
func loadModelStatsFromDB(maxRequestID, maxErrorID int64) (map[string]*modelStat, error) {
	d, err := db.Get()
	if err != nil {
		return nil, err
	}
	stats := make(map[string]*modelStat)
	rows, err := d.Query(`SELECT model, SUM(n), SUM(i), SUM(o), SUM(cr), SUM(cw), SUM(c), MAX(lt) FROM (
SELECT model, COUNT(*) AS n,
COALESCE(SUM(in_tokens), 0) AS i, COALESCE(SUM(out_tokens), 0) AS o,
COALESCE(SUM(cache_read_tokens), 0) AS cr, COALESCE(SUM(cache_write_tokens), 0) AS cw,
COALESCE(SUM(credits), 0) AS c, COALESCE(MAX(ts), 0) AS lt
FROM requests WHERE id <= ? AND model != '' AND account_id != '' GROUP BY model
UNION ALL
SELECT model, SUM(request_count), SUM(in_tokens), SUM(out_tokens),
SUM(cache_read_tokens), SUM(cache_write_tokens), SUM(credits), MAX(last_ts)
FROM request_rollup WHERE model != '' AND account_id != '' GROUP BY model
) GROUP BY model`, maxRequestID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var model string
		ms := &modelStat{}
		if err := rows.Scan(&model, &ms.Reqs, &ms.InTokens, &ms.OutTokens, &ms.CacheReadTokens, &ms.CacheWriteTokens, &ms.Credits, &ms.LastUsed); err != nil {
			rows.Close()
			return nil, err
		}
		stats[model] = ms
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	rows, err = d.Query(`SELECT model, SUM(n) FROM (
SELECT model, COUNT(*) AS n FROM errors WHERE id <= ? AND model != '' AND account_id != '' GROUP BY model
UNION ALL
SELECT model, SUM(error_count) FROM error_rollup WHERE model != '' AND account_id != '' GROUP BY model
) GROUP BY model`, maxErrorID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var model string
		var retries int64
		if err := rows.Scan(&model, &retries); err != nil {
			return nil, err
		}
		ms, ok := stats[model]
		if !ok {
			ms = &modelStat{}
			stats[model] = ms
		}
		ms.Retries = retries
	}
	return stats, rows.Err()
}

// maxLoggedIDs is the newest request and error row ids.
func maxLoggedIDs() (requestID, errorID int64, err error) {
	d, err := db.Get()
	if err != nil {
		return 0, 0, err
	}
	if err := d.QueryRow(`SELECT COALESCE(MAX(id), 0) FROM requests`).Scan(&requestID); err != nil {
		return 0, 0, err
	}
	if err := d.QueryRow(`SELECT COALESCE(MAX(id), 0) FROM errors`).Scan(&errorID); err != nil {
		return 0, 0, err
	}
	return requestID, errorID, nil
}

// modelWarmup is the model-mix half of a LoadFromDB, left to run later: it
// sums every row up to the ids logged when the rings were rebuilt.
type modelWarmup struct {
	store                    *observeStore
	maxRequestID, maxErrorID int64
	// generation is the store's reset count the rings were rebuilt at; a
	// reset since then (a stats reset) makes the logged totals stale.
	generation uint64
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

// loadWindowFromDB resets the store and rebuilds the rings and recent lists,
// which index scans keep fast. The model mix scans the whole log, so it is
// left to the returned warmup; requests logged meanwhile count live on top.
func (s *observeStore) loadWindowFromDB() (*modelWarmup, error) {
	if s == nil {
		return &modelWarmup{}, nil
	}
	reqs, err := loadRecentRequestsFromDB(observeRecentReqs)
	if err != nil {
		return nil, err
	}
	errs, err := loadRecentErrorsFromDB(observeRecentErrs)
	if err != nil {
		return nil, err
	}
	_, curMin := curSlot(observeNow().Unix())
	sinceMin := curMin - observeMinuteSlots + 1
	minutes, err := loadMinuteRowsFromDB(sinceMin)
	if err != nil {
		return nil, err
	}
	//! Read before the reset: a request counted after it is logged after it too,
	//! so the warmup's id bound never counts it a second time.
	maxRequestID, maxErrorID, err := maxLoggedIDs()
	if err != nil {
		return nil, err
	}

	s.mu.Lock()
	s.resetLocked()
	generation := s.generation
	for i := len(reqs) - 1; i >= 0; i-- {
		s.recentRequests[s.recentReqIdx] = reqs[i]
		s.recentReqIdx = (s.recentReqIdx + 1) % observeRecentReqs
	}
	for i := len(errs) - 1; i >= 0; i-- {
		s.recentErrors[s.recentErrIdx] = errs[i]
		s.recentErrIdx = (s.recentErrIdx + 1) % observeRecentErrs
	}
	for _, row := range minutes {
		//! Rows past the current minute (a clock step back) would overwrite live slots.
		if row.minute < sinceMin || row.minute > curMin {
			continue
		}
		slot := int(row.minute % observeMinuteSlots)
		addMinute(touchBucket(&s.globalRing, slot, row.minute), row.bucket)
		if ring := s.getOrCreateAccountRing(row.accountID); ring != nil {
			addMinute(touchBucket(ring, slot, row.minute), row.bucket)
		}
	}
	s.mu.Unlock()
	s.seq.Add(1)

	logger.Infof("[Observe] Warmed %s, %s, %s from db", textfmt.Count(len(reqs), "request", "requests"), textfmt.Count(len(errs), "error", "errors"), textfmt.Count(len(minutes), "minute row", "minute rows"))
	return &modelWarmup{store: s, maxRequestID: maxRequestID, maxErrorID: maxErrorID, generation: generation}, nil
}

// run adds the logged model totals to the model mix, on top of whatever was
// counted live since loadWindowFromDB.
func (w *modelWarmup) run() error {
	if w == nil || w.store == nil {
		return nil
	}
	models, err := loadModelStatsFromDB(w.maxRequestID, w.maxErrorID)
	if err != nil {
		return err
	}
	s := w.store
	s.mu.Lock()
	if s.generation != w.generation {
		s.mu.Unlock()
		return nil
	}
	for model, logged := range models {
		ms := s.modelStatLocked(model)
		ms.Reqs += logged.Reqs
		ms.Retries += logged.Retries
		ms.InTokens += logged.InTokens
		ms.OutTokens += logged.OutTokens
		ms.CacheReadTokens += logged.CacheReadTokens
		ms.CacheWriteTokens += logged.CacheWriteTokens
		ms.Credits += logged.Credits
		ms.LastUsed = max(ms.LastUsed, logged.LastUsed)
	}
	s.mu.Unlock()
	s.seq.Add(1)

	logger.Infof("[Observe] Warmed %s from db", textfmt.Count(len(models), "model", "models"))
	return nil
}

func addMinute(dst *minuteBucket, src minuteBucket) {
	dst.Reqs += src.Reqs
	dst.Successes += src.Successes
	dst.Failures += src.Failures
	dst.Retries += src.Retries
	dst.InTokens += src.InTokens
	dst.OutTokens += src.OutTokens
	dst.CacheReadTokens += src.CacheReadTokens
	dst.CacheWriteTokens += src.CacheWriteTokens
	dst.Credits += src.Credits
}
