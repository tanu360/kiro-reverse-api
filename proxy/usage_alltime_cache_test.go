package proxy

import (
	"fmt"
	"math/rand/v2"
	"reflect"
	"sync"
	"testing"
	"time"

	"kiro-proxy/db"
)

// trafficHistoryUncached is queryTrafficHistory as it was before trafficHistoryCache: every sum
// read again from the tables in one transaction. The cached answer must equal it.
func trafficHistoryUncached(now time.Time, tzOffsetMin int) (trafficHistoryResponse, error) {
	off := int64(tzOffsetMin) * 60
	curDay := localDay(now.Unix(), off)
	resp := trafficHistoryResponse{Range: usageRangeAll, TZOffset: tzOffsetMin, NowUnix: now.Unix()}
	d, err := db.Read()
	if err != nil {
		return resp, err
	}
	tx, err := d.Begin()
	if err != nil {
		return resp, err
	}
	defer tx.Rollback()

	type dayRow struct {
		day int64
		c   trafficCounts
	}
	var dated []dayRow
	firstDay := curDay
	steps := []struct {
		query string
		args  []interface{}
		read  func(*dayRow) []interface{}
	}{
		{`SELECT (ts + ?) / ? AS b,
COALESCE(SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END), 0),
COALESCE(SUM(CASE WHEN success = 1 THEN 0 ELSE 1 END), 0)
FROM requests GROUP BY b`, []interface{}{off, daySeconds}, func(r *dayRow) []interface{} { return []interface{}{&r.day, &r.c.Succeeded, &r.c.Failed} }},
		{`SELECT day,
COALESCE(SUM(CASE WHEN success = 1 THEN request_count ELSE 0 END), 0),
COALESCE(SUM(CASE WHEN success = 1 THEN 0 ELSE request_count END), 0)
FROM request_rollup_daily GROUP BY day`, nil, func(r *dayRow) []interface{} { return []interface{}{&r.day, &r.c.Succeeded, &r.c.Failed} }},
		{`SELECT (ts + ?) / ? AS b, COUNT(*) FROM errors GROUP BY b`, []interface{}{off, daySeconds}, func(r *dayRow) []interface{} { return []interface{}{&r.day, &r.c.Retried} }},
		{`SELECT day, COALESCE(SUM(error_count), 0) FROM error_rollup_daily GROUP BY day`, nil, func(r *dayRow) []interface{} { return []interface{}{&r.day, &r.c.Retried} }},
	}
	for _, step := range steps {
		rows, err := tx.Query(step.query, step.args...)
		if err != nil {
			return resp, err
		}
		for rows.Next() {
			var row dayRow
			if err := rows.Scan(step.read(&row)...); err != nil {
				rows.Close()
				return resp, err
			}
			dated = append(dated, row)
			firstDay = min(firstDay, row.day)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return resp, err
		}
	}
	layout := newLifetimeLayout(firstDay, curDay)
	resp.Bucket = layout.bucket
	resp.BucketSeconds = layout.bucketSec
	resp.Buckets = layout.unixStarts(off)
	resp.From = layout.starts[0]*daySeconds - off
	resp.To = layout.end*daySeconds - off
	resp.Series = make([]trafficCounts, len(layout.starts))
	for _, row := range dated {
		if idx := layout.index(row.day); idx >= 0 {
			resp.Series[idx].add(row.c)
			resp.Totals.add(row.c)
		}
	}
	var earlier trafficCounts
	rows, err := tx.Query(undatedRequestsSQL)
	if err != nil {
		return resp, err
	}
	for rows.Next() {
		var (
			keyID   string
			success bool
			n       int64
			ignored [3]float64
		)
		if err := rows.Scan(&keyID, &success, &n, &ignored[0], &ignored[1], &ignored[2]); err != nil {
			rows.Close()
			return resp, err
		}
		if success {
			earlier.Succeeded += n
		} else {
			earlier.Failed += n
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return resp, err
	}
	if err := tx.QueryRow(undatedErrorsSQL).Scan(&earlier.Retried); err != nil {
		return resp, err
	}
	if earlier != (trafficCounts{}) {
		resp.Totals.add(earlier)
		resp.Earlier = &earlier
	}
	return resp, nil
}

// cachedTrafficDays is the cache's entry for an offset, nil when it has none.
func cachedTrafficDays(tzOffsetMin int) *trafficDays {
	trafficHistoryCache.mu.Lock()
	defer trafficHistoryCache.mu.Unlock()
	return trafficHistoryCache.offsets[tzOffsetMin]
}

func checkTrafficHistory(t *testing.T, now time.Time, tz int, step int, op string) {
	t.Helper()
	got, err := queryTrafficHistory(now, tz)
	if err != nil {
		t.Fatalf("step %d (%s) tz %d: %v", step, op, tz, err)
	}
	want, err := trafficHistoryUncached(now, tz)
	if err != nil {
		t.Fatalf("step %d (%s) tz %d uncached: %v", step, op, tz, err)
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("step %d (%s) tz %d:\ncached   %+v\nuncached %+v", step, op, tz, got, want)
	}
}

// Every change the request and error logs see, in random order, at offsets on both sides of
// UTC: after each one the cached chart equals the one summed from the tables.
func TestTrafficHistoryCacheMatchesUncached(t *testing.T) {
	for seed := uint64(1); seed <= 4; seed++ {
		t.Run(fmt.Sprintf("seed%d", seed), func(t *testing.T) {
			setupApiKeyUsageTest(t)
			rng := rand.New(rand.NewPCG(seed, 0x7aff1c))
			d, err := db.Get()
			if err != nil {
				t.Fatal(err)
			}
			now := time.Date(2026, 11, 14, 15, 0, 0, 0, time.UTC)
			accounts := []string{"acc-a", "acc-b", "acc-c"}
			models := []string{"auto", "claude-sonnet-4.5"}
			keys := []string{"", "key-1", "key-2"}
			// Fixed offsets on both sides of UTC, and more than the cache keeps.
			offsets := []int{-840, -300, 0, 60, 330, 345, 600, 840}
			// A ts in the last span days, often on a local midnight of one of the offsets.
			randTS := func(span int64) int64 {
				ts := now.Unix() - rng.Int64N(span*daySeconds)
				switch rng.IntN(4) {
				case 0:
					off := int64(offsets[rng.IntN(len(offsets))]) * 60
					ts = localDay(ts, off)*daySeconds - off + rng.Int64N(3) - 1
				case 1:
					// Before 1970: the day numbers truncate toward zero.
					ts = -rng.Int64N(3 * daySeconds)
				}
				return ts
			}
			var requestIDs []int64
			hits := 0
			queries := 0
			const steps = 220
			for step := 0; step < steps; step++ {
				var op string
				switch r := rng.IntN(100); {
				case r < 35:
					op = "log requests"
					for n := 1 + rng.IntN(5); n > 0; n-- {
						span := int64(5)
						if rng.IntN(3) == 0 {
							span = 900
						}
						id, err := persistRequestRecord(requestRecord{
							TS:        randTS(span),
							AccountID: accounts[rng.IntN(len(accounts))],
							APIKeyID:  keys[rng.IntN(len(keys))],
							Model:     models[rng.IntN(len(models))],
							Success:   rng.IntN(4) != 0,
							Credits:   float64(rng.IntN(10)) / 10,
						})
						if err != nil {
							t.Fatal(err)
						}
						requestIDs = append(requestIDs, id)
					}
				case r < 50:
					op = "log errors"
					for n := 1 + rng.IntN(3); n > 0; n-- {
						if err := persistErrorRecord(errorRecord{TS: randTS(400), AccountID: accounts[rng.IntN(len(accounts))], Model: models[rng.IntN(len(models))], Status: 500}); err != nil {
							t.Fatal(err)
						}
					}
				case r < 56:
					op = "late credits"
					if len(requestIDs) > 0 {
						if err := addPersistedRequestCredits(requestIDs[rng.IntN(len(requestIDs))], 0.5); err != nil {
							t.Fatal(err)
						}
					}
				case r < 60:
					// Columns the chart does not read, changed without requestLogChanged as
					// markProxyFailure and db.MaskRequestKeys change them.
					op = "update other columns"
					if _, err := d.Exec(`UPDATE requests SET error_type = 'proxy', api_key = '****' WHERE id % 3 = ?`, rng.IntN(3)); err != nil {
						t.Fatal(err)
					}
				case r < 72:
					op = "prune requests"
					if _, err := pruneRequestsBatch(d, now.Unix()-rng.Int64N(400)*daySeconds, 1+rng.IntN(20)); err != nil {
						t.Fatal(err)
					}
				case r < 80:
					op = "prune errors"
					if _, err := pruneErrorsBatch(d, now.Unix()-rng.Int64N(400)*daySeconds, 1+rng.IntN(20)); err != nil {
						t.Fatal(err)
					}
				case r < 84:
					op = "merge accounts"
					keep := rng.IntN(len(accounts))
					removed := (keep + 1 + rng.IntN(len(accounts)-1)) % len(accounts)
					if _, err := moveAccountHistory(accounts[keep], []string{accounts[removed]}); err != nil {
						t.Fatal(err)
					}
				case r < 87:
					op = "legacy rollups"
					if _, err := d.Exec(`INSERT INTO request_rollup (model, account_id, api_key_id, success, request_count) VALUES ('m-old', ?, '', ?, ?)
ON CONFLICT (model, account_id, api_key_id, success) DO UPDATE SET request_count = request_count + excluded.request_count`,
						accounts[rng.IntN(len(accounts))], rng.IntN(2), 1+rng.IntN(5)); err != nil {
						t.Fatal(err)
					}
					if _, err := d.Exec(`INSERT INTO error_rollup (model, account_id, error_count) VALUES ('m-old', ?, ?)
ON CONFLICT (model, account_id) DO UPDATE SET error_count = error_count + excluded.error_count`, accounts[rng.IntN(len(accounts))], 1+rng.IntN(3)); err != nil {
						t.Fatal(err)
					}
					requestLogChanged()
				case r < 90:
					op = "reset"
					if err := resetRequestLog(); err != nil {
						t.Fatal(err)
					}
					requestIDs = nil
				default:
					op = "time passes"
					now = now.Add(time.Duration(rng.Int64N(3*daySeconds)) * time.Second)
				}
				for _, tz := range []int{offsets[rng.IntN(len(offsets))], offsets[rng.IntN(len(offsets))], 0} {
					before := cachedTrafficDays(tz)
					checkTrafficHistory(t, now, tz, step, op)
					queries++
					if before != nil && cachedTrafficDays(tz) == before {
						hits++
					}
				}
			}
			// The cache answers most polls from rows logged since, not by summing everything again.
			if hits < queries/3 {
				t.Fatalf("cache answered %d of %d polls", hits, queries)
			}
		})
	}
}

// Polls at several offsets while requests and errors are logged and pruned: no race, no error,
// and once the writers stop every offset's chart equals the one summed from the tables.
func TestTrafficHistoryCacheConcurrent(t *testing.T) {
	setupApiKeyUsageTest(t)
	d, err := db.Get()
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 11, 14, 15, 0, 0, 0, time.UTC)
	offsets := []int{-300, 0, 330, 840, 60, -840}
	stop := make(chan struct{})
	var writers, readers sync.WaitGroup
	for w := 0; w < 3; w++ {
		writers.Add(1)
		go func(w int) {
			defer writers.Done()
			rng := rand.New(rand.NewPCG(uint64(w), 1))
			for i := 0; i < 150; i++ {
				ts := now.Unix() - rng.Int64N(200*daySeconds)
				switch rng.IntN(10) {
				case 0:
					if _, err := pruneRequestsBatch(d, now.Unix()-rng.Int64N(200)*daySeconds, 5); err != nil {
						t.Error(err)
						return
					}
				case 1:
					if _, err := pruneErrorsBatch(d, now.Unix()-rng.Int64N(200)*daySeconds, 5); err != nil {
						t.Error(err)
						return
					}
				case 2, 3:
					if err := persistErrorRecord(errorRecord{TS: ts, AccountID: "acc-a", Model: "auto"}); err != nil {
						t.Error(err)
						return
					}
				default:
					if _, err := persistRequestRecord(requestRecord{TS: ts, AccountID: "acc-a", Model: "auto", Success: rng.IntN(3) != 0}); err != nil {
						t.Error(err)
						return
					}
				}
			}
		}(w)
	}
	for r := 0; r < 4; r++ {
		readers.Add(1)
		go func(r int) {
			defer readers.Done()
			for i := 0; ; i++ {
				select {
				case <-stop:
					return
				default:
				}
				if _, err := queryTrafficHistory(now, offsets[(r+i)%len(offsets)]); err != nil {
					t.Error(err)
					return
				}
			}
		}(r)
	}
	writers.Wait()
	close(stop)
	readers.Wait()
	for _, tz := range offsets {
		checkTrafficHistory(t, now, tz, 0, "after concurrent writes")
	}
}

// A new database handle (a restart, a test's fresh database) drops what the cache kept.
func TestTrafficHistoryCacheNewDatabase(t *testing.T) {
	now := time.Date(2026, 11, 14, 15, 0, 0, 0, time.UTC)
	setupApiKeyUsageTest(t)
	insertUsageRows(t, usageRow{ts: now.Unix() - 3*daySeconds, success: true, repeated: 3})
	checkTrafficHistory(t, now, 0, 0, "first database")
	setupApiKeyUsageTest(t)
	insertUsageRows(t, usageRow{ts: now.Unix() - daySeconds, success: false})
	checkTrafficHistory(t, now, 0, 1, "second database")
	got, err := queryTrafficHistory(now, 0)
	if err != nil {
		t.Fatal(err)
	}
	if got.Totals != (trafficCounts{Failed: 1}) {
		t.Fatalf("second database totals %+v", got.Totals)
	}
}

// Merging accounts merges their rollups, and with them what each group holds beyond its daily
// rows, the undated traffic: the cache sums again.
func TestTrafficHistoryCacheSeesAccountMerge(t *testing.T) {
	setupApiKeyUsageTest(t)
	now := time.Date(2026, 11, 14, 15, 0, 0, 0, time.UTC)
	d, err := db.Get()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := d.Exec(`INSERT INTO request_rollup (model, account_id, api_key_id, success, request_count) VALUES ('auto', 'acc-a', '', 1, 5);
INSERT INTO request_rollup_daily (day, model, account_id, api_key_id, keyless, success, request_count) VALUES (?, 'auto', 'acc-b', '', 1, 1, 3)`, now.Unix()/daySeconds-2); err != nil {
		t.Fatal(err)
	}
	requestLogChanged()
	checkTrafficHistory(t, now, 0, 0, "before the merge")
	if _, err := moveAccountHistory("acc-a", []string{"acc-b"}); err != nil {
		t.Fatal(err)
	}
	checkTrafficHistory(t, now, 0, 1, "after the merge")
	got, err := queryTrafficHistory(now, 0)
	if err != nil {
		t.Fatal(err)
	}
	if got.Earlier == nil || *got.Earlier != (trafficCounts{Succeeded: 2}) {
		t.Fatalf("earlier after the merge %+v", got.Earlier)
	}
}
