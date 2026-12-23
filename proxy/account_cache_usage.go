package proxy

import (
	"encoding/json"
	"net/http"

	"kiro-proxy/config"
	"kiro-proxy/db"
)

// accountCacheUsage is how much of one account's input came from the prompt
// cache, over its whole request log (the rows log retention pruned included).
type accountCacheUsage struct {
	// InTokens is the input of its successful requests, cache reads and writes included.
	InTokens int64 `json:"inTokens"`
	// CacheReadTokens is the part of InTokens read from the cache. Kiro's own
	// count where it reported one, this proxy's estimate elsewhere (resolveCacheTokens).
	CacheReadTokens int64 `json:"cacheReadTokens"`
}

// loadAccountCacheUsage sums each account's input and cache reads. The hit rate
// is one over the other, so long requests weigh more than short ones: an
// average of per-request percentages would let a few tiny prompts hide a large
// uncached one.
//
// Failed requests are left out: they carry an input estimate and never a cache
// count, so they would read as misses. An account with no cache read or write
// at all is left out too: nothing says its input was ever looked up in a cache
// (rows from before the counts were kept hold zeros as well).
func loadAccountCacheUsage() (map[string]accountCacheUsage, error) {
	d, err := db.Read()
	if err != nil {
		return nil, err
	}
	//! One statement over the log and its rollup, so a prune between two reads cannot count a
	//! row twice or miss it.
	rows, err := d.Query(`SELECT account_id, SUM(i), SUM(cr) FROM (
SELECT account_id, SUM(in_tokens) AS i, SUM(cache_read_tokens) AS cr, SUM(cache_write_tokens) AS cw
FROM requests WHERE success = 1 AND account_id != '' GROUP BY account_id
UNION ALL
SELECT account_id, SUM(in_tokens), SUM(cache_read_tokens), SUM(cache_write_tokens)
FROM request_rollup WHERE success = 1 AND account_id != '' GROUP BY account_id
) GROUP BY account_id HAVING SUM(i) > 0 AND SUM(cr) + SUM(cw) > 0`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[string]accountCacheUsage)
	for rows.Next() {
		var id string
		var usage accountCacheUsage
		if err := rows.Scan(&id, &usage.InTokens, &usage.CacheReadTokens); err != nil {
			return nil, err
		}
		out[id] = usage
	}
	return out, rows.Err()
}

type accountCacheUsageResponse struct {
	// Accounts holds the configured accounts with cache counts; one missing has no data.
	Accounts map[string]accountCacheUsage `json:"accounts"`
}

// apiAccountCacheUsage serves GET /admin/api/accounts/cache-usage.
func (h *Handler) apiAccountCacheUsage(w http.ResponseWriter, _ *http.Request) {
	usage, err := loadAccountCacheUsage()
	if err != nil {
		writeAdminErr(w, http.StatusInternalServerError, err, codeInternalError)
		return
	}
	out := accountCacheUsageResponse{Accounts: make(map[string]accountCacheUsage)}
	for _, acc := range config.GetAccounts() {
		if u, ok := usage[acc.ID]; ok {
			out.Accounts[acc.ID] = u
		}
	}
	json.NewEncoder(w).Encode(out)
}
