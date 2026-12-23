package proxy

import (
	"cmp"
	"encoding/json"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"kiro-proxy/config"
)

const (
	accountPageDefaultSize = 25
	accountPageMaxSize     = 200
)

// accountListStatuses are the statuses of an account row, worst first: the
// order the list sorts in. The admin UI draws the same status from the row's
// fields (accountStatus in ui/src/features/accounts/account-model.ts), so a
// filter always matches the pill a row shows.
var accountListStatuses = []string{
	"banned", "suspended", "noToken", "outOfCredits", "creditLimit", "expired", "disabled", "active",
}

// accountStatusAttention filters on every status that needs a look: all but
// active and disabled.
const accountStatusAttention = "attention"

// accountListQuery is one view of the accounts list. An empty filter matches
// every account.
type accountListQuery struct {
	Search, Status, Plan, Auth, Region, Enabled, Tag string
	Sort                                             string
	Desc                                             bool
}

func parseAccountListQuery(v url.Values) accountListQuery {
	return accountListQuery{
		Search:  strings.ToLower(strings.TrimSpace(v.Get("search"))),
		Status:  v.Get("status"),
		Plan:    v.Get("plan"),
		Auth:    v.Get("auth"),
		Region:  v.Get("region"),
		Enabled: v.Get("enabled"),
		Tag:     config.NormalizeAccountTag(v.Get("tag")),
		Sort:    v.Get("sort"),
		Desc:    v.Get("order") == "desc",
	}
}

// accountListRow is an account with the values the list filters on.
type accountListRow struct {
	config.Account
	stats                               config.Account
	status, plan, auth, region, enabled string
}

func (h *Handler) accountListRows(now time.Time) []accountListRow {
	accounts := config.GetAccounts()
	stats := h.poolAccountsByID()
	overUsage := config.GetAllowOverUsage()
	rows := make([]accountListRow, len(accounts))
	for i, a := range accounts {
		rows[i] = accountListRow{
			Account: a,
			stats:   accountStats(stats, a),
			status:  accountListStatus(a, h.pool.CreditLimitReached(a), overUsage, now),
			plan:    accountPlanKey(a.SubscriptionType),
			auth:    accountAuthKey(a),
			region:  cmp.Or(a.Region, "us-east-1"),
			enabled: "off",
		}
		if a.Enabled {
			rows[i].enabled = "on"
		}
	}
	return rows
}

// accountListStatus is the one status a row shows: the worst state it is in.
func accountListStatus(a config.Account, overCreditLimit, allowOverUsage bool, now time.Time) string {
	banned := a.BanStatus != "" && a.BanStatus != "ACTIVE" && a.BanStatus != "DISABLED"
	switch {
	case banned && a.BanReason == banReasonSuspended:
		return "suspended"
	case banned:
		return "banned"
	case a.AccessToken == "":
		return "noToken"
	case a.UsageLimit > 0 && a.UsageCurrent >= a.UsageLimit && !allowOverUsage && !strings.EqualFold(a.OverageStatus, "ENABLED"):
		return "outOfCredits"
	case overCreditLimit:
		return "creditLimit"
	case a.ExpiresAt != 0 && a.ExpiresAt < now.Unix():
		return "expired"
	//! The pool leaves a silenced account out as it does a disabled one.
	case !a.Enabled || a.Silent || a.BanStatus == "DISABLED":
		return "disabled"
	}
	return "active"
}

// accountPlanKey is the plan tier, or the raw subscription type when unknown.
func accountPlanKey(subscription string) string {
	plan := strings.ToUpper(subscription)
	switch {
	case strings.Contains(plan, "POWER"):
		return "power"
	case strings.Contains(plan, "PRO_PLUS") || strings.Contains(plan, "PROPLUS"):
		return "proPlus"
	case strings.Contains(plan, "PRO_MAX") || strings.Contains(plan, "PROMAX"):
		return "proMax"
	case strings.Contains(plan, "PRO"):
		return "pro"
	case strings.Contains(plan, "FREE") || plan == "":
		return "free"
	}
	return subscription
}

// accountAuthKey names the sign-in method once for all its spellings; an
// unknown one is kept in lower case.
func accountAuthKey(a config.Account) string {
	raw := strings.ToLower(cmp.Or(a.Provider, a.AuthMethod))
	switch raw {
	case "idc", "enterprise":
		return "enterprise"
	case "external_idp", "azuread", "microsoft":
		return "microsoft"
	case "apikey", "api_key":
		return "apiKey"
	case "builderid":
		return "builderId"
	}
	return raw
}

func (q accountListQuery) matches(row accountListRow) bool {
	if q.Status == accountStatusAttention {
		if row.status == "active" || row.status == "disabled" {
			return false
		}
	} else if q.Status != "" && row.status != q.Status {
		return false
	}
	if (q.Plan != "" && row.plan != q.Plan) || (q.Auth != "" && row.auth != q.Auth) ||
		(q.Region != "" && row.region != q.Region) || (q.Enabled != "" && row.enabled != q.Enabled) {
		return false
	}
	if q.Tag != "" && !slices.ContainsFunc(row.Tags, func(tag string) bool { return strings.EqualFold(tag, q.Tag) }) {
		return false
	}
	if q.Search == "" {
		return true
	}
	contains := func(text string) bool { return strings.Contains(strings.ToLower(text), q.Search) }
	return contains(row.Email) || contains(row.Nickname) || contains(row.Notes) || slices.ContainsFunc(row.Tags, contains)
}

// filter keeps the matching rows, in the query's order.
func (q accountListQuery) filter(rows []accountListRow) []accountListRow {
	matched := make([]accountListRow, 0, len(rows))
	for _, row := range rows {
		if q.matches(row) {
			matched = append(matched, row)
		}
	}
	switch q.Sort {
	case "account":
		names := make(map[string]string, len(matched))
		for _, row := range matched {
			names[row.ID] = strings.ToLower(cmp.Or(row.Email, row.ID))
		}
		sortAccountRows(matched, q.Desc, func(row accountListRow) (string, bool) { return names[row.ID], true })
	case "status":
		sortAccountRows(matched, q.Desc, func(row accountListRow) (int, bool) {
			return slices.Index(accountListStatuses, row.status), true
		})
	case "usage":
		sortAccountRows(matched, q.Desc, func(row accountListRow) (float64, bool) {
			if row.UsageLimit > 0 {
				return row.UsagePercent, true
			}
			return row.TrialUsagePercent, row.TrialUsageLimit > 0
		})
	case "requests":
		sortAccountRows(matched, q.Desc, func(row accountListRow) (int, bool) { return row.stats.RequestCount, true })
	case "lastUsed":
		sortAccountRows(matched, q.Desc, func(row accountListRow) (int64, bool) {
			return row.stats.LastUsed, row.stats.LastUsed != 0
		})
	case "expiry":
		sortAccountRows(matched, q.Desc, func(row accountListRow) (int64, bool) { return row.ExpiresAt, row.ExpiresAt != 0 })
	}
	return matched
}

// sortAccountRows sorts by key. Rows without a value stay last in both
// directions, and ties keep the order the accounts were added in.
func sortAccountRows[K cmp.Ordered](rows []accountListRow, desc bool, key func(accountListRow) (K, bool)) {
	slices.SortStableFunc(rows, func(a, b accountListRow) int {
		av, aok := key(a)
		bv, bok := key(b)
		if !aok || !bok {
			switch {
			case aok:
				return -1
			case bok:
				return 1
			}
			return 0
		}
		if desc {
			return cmp.Compare(bv, av)
		}
		return cmp.Compare(av, bv)
	})
}

// accountFilterOption is one value a filter offers and how many of all the
// accounts have it. Label is the account's own text, for a value the UI has no
// name for.
type accountFilterOption struct {
	Value string `json:"value"`
	Label string `json:"label"`
	Count int    `json:"count"`
}

func accountFilterOptions(rows []accountListRow) map[string][]accountFilterOption {
	options := map[string][]accountFilterOption{}
	index := map[[2]string]int{}
	add := func(filter, value, label string) {
		key := [2]string{filter, value}
		i, ok := index[key]
		if !ok {
			i = len(options[filter])
			index[key] = i
			options[filter] = append(options[filter], accountFilterOption{Value: value, Label: label})
		}
		options[filter][i].Count++
	}
	for _, filter := range []string{"status", "plan", "auth", "region", "enabled", "tag"} {
		options[filter] = []accountFilterOption{}
	}
	for _, row := range rows {
		add("status", row.status, row.status)
		add("plan", row.plan, cmp.Or(row.SubscriptionTitle, row.SubscriptionType))
		add("auth", row.auth, cmp.Or(row.Provider, row.AuthMethod))
		add("region", row.region, row.region)
		add("enabled", row.enabled, row.enabled)
		//! Spellings that differ only in case are one tag; its first spelling is the label.
		for _, tag := range config.NormalizeAccountTags(row.Tags) {
			add("tag", strings.ToLower(tag), tag)
		}
	}
	return options
}

// apiAccountsPage serves one page of the accounts list. Counts and filter
// values cover every account, so the filters never offer an empty list.
func (h *Handler) apiAccountsPage(w http.ResponseWriter, r *http.Request) {
	values := r.URL.Query()
	page, pageSize := 1, accountPageDefaultSize
	if n, err := strconv.Atoi(values.Get("page")); err == nil && n > 0 {
		page = n
	}
	if n, err := strconv.Atoi(values.Get("pageSize")); err == nil && n > 0 {
		pageSize = min(n, accountPageMaxSize)
	}
	rows := h.accountListRows(time.Now())
	inRotation := 0
	for _, row := range rows {
		if config.InRotation(row.Account) {
			inRotation++
		}
	}
	matched := parseAccountListQuery(values).filter(rows)
	//! A page past the end (its accounts were deleted, an old link) is the last one, not an empty list.
	page = min(page, max(1, (len(matched)+pageSize-1)/pageSize))
	start := (page - 1) * pageSize
	items := []map[string]interface{}{}
	for _, row := range matched[start:min(start+pageSize, len(matched))] {
		items = append(items, h.accountListItem(row.Account, row.stats))
	}
	json.NewEncoder(w).Encode(map[string]interface{}{
		"accounts":    items,
		"total":       len(matched),
		"page":        page,
		"pageSize":    pageSize,
		"allAccounts": len(rows),
		"inRotation":  inRotation,
		"filters":     accountFilterOptions(rows),
	})
}

// apiAccountRefs lists every account a view matches, on all its pages, with
// the few fields a selection needs: a name for a failure, and the ban a batch
// Enable leaves alone.
func (h *Handler) apiAccountRefs(w http.ResponseWriter, r *http.Request) {
	refs := []map[string]string{}
	for _, row := range parseAccountListQuery(r.URL.Query()).filter(h.accountListRows(time.Now())) {
		refs = append(refs, map[string]string{"id": row.ID, "email": row.Email, "banStatus": row.BanStatus})
	}
	json.NewEncoder(w).Encode(refs)
}

func (h *Handler) apiGetAccount(w http.ResponseWriter, _ *http.Request, id string) {
	accounts := config.GetAccounts()
	i := slices.IndexFunc(accounts, func(a config.Account) bool { return a.ID == id })
	if i < 0 {
		writeAdminError(w, http.StatusNotFound, codeAccountNotFound, "Account not found")
		return
	}
	json.NewEncoder(w).Encode(h.accountListItem(accounts[i], accountStats(h.poolAccountsByID(), accounts[i])))
}

// poolAccountsByID is the pool's live copy of each account it holds.
func (h *Handler) poolAccountsByID() map[string]config.Account {
	accounts := h.pool.GetAllAccounts()
	byID := make(map[string]config.Account, len(accounts))
	for _, a := range accounts {
		byID[a.ID] = a
	}
	return byID
}
