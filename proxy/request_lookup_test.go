package proxy

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"kiro-proxy/config"
	"kiro-proxy/db"
)

// lookupTestCredits is billedAnswer's 0.25 and the 0.01 writeKiroEvents bills.
const lookupTestCredits = 0.26

const lookupTestBody = `{"model":"claude-haiku-4.5","max_tokens":100,"messages":[{"role":"user","content":"hi"}]}`

func lookupHandler(t *testing.T, upstream http.HandlerFunc) *Handler {
	t.Helper()
	h := newStreamTestHandler(t, upstream)
	config.SetPassword("admin-password")
	requireKeys(t)
	addTestKey(t, config.ApiKeyEntry{Name: "mine", Key: "sk-lookup-mine"})
	addTestKey(t, config.ApiKeyEntry{Name: "other", Key: "sk-lookup-other"})
	setTestResponseHeaders(t, config.ResponseHeaderRule{Name: "X-Request-Id", Value: "{request_id}", Enabled: true})
	return h
}

func billedAnswer(t *testing.T) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		writeKiroEvents(t, w, "END_TURN", answerFrame(t, "Hello."),
			awsEventStreamFrame(t, "meteringEvent", map[string]interface{}{"usage": 0.25}))
	}
}

func lookedUp(t *testing.T, rec *httptest.ResponseRecorder, status int) map[string]interface{} {
	t.Helper()
	if rec.Code != status {
		t.Fatalf("status = %d, want %d: %s", rec.Code, status, rec.Body)
	}
	var body map[string]interface{}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("%v in %s", err, rec.Body)
	}
	return body
}

func TestRequestLookupReadsTheCostByItsID(t *testing.T) {
	h := lookupHandler(t, billedAnswer(t))
	for _, stream := range []string{"", `"stream":true,`} {
		sent := serveClient(h, http.MethodPost, "/v1/messages", "sk-lookup-mine", strings.Replace(lookupTestBody, "{", "{"+stream, 1))
		id := sentHeaders(sent).Get("X-Request-Id")
		if sent.Code != http.StatusOK || id == "" {
			t.Fatalf("status %d, id %q: %s", sent.Code, id, sent.Body)
		}
		client := lookedUp(t, serveClient(h, http.MethodGet, "/v1/requests/"+id, "sk-lookup-mine", ""), http.StatusOK)
		admin := lookedUp(t, serveRegionTestAdmin(h, http.MethodGet, "/admin/api/observe/requests/"+id, ""), http.StatusOK)
		for name, view := range map[string]map[string]interface{}{"client": client, "admin": admin} {
			if view["requestId"] != id || view["state"] != "done" || view["creditsPending"] != false ||
				view["credits"] != lookupTestCredits || view["status"] != 200.0 || view["success"] != true ||
				view["model"] != "claude-haiku-4.5" || view["inTokens"].(float64) <= 0 || view["outTokens"].(float64) <= 0 {
				t.Fatalf("%s: %v", name, view)
			}
		}
		if admin["accountId"] != "only" {
			t.Fatalf("the admin does not see the account: %v", admin)
		}
		for _, hidden := range []string{"accountId", "email", "apiKeyId", "attempts", "message", "conversationId"} {
			if _, ok := client[hidden]; ok {
				t.Fatalf("the client sees %s: %v", hidden, client)
			}
		}
	}
}

func TestRequestLookupKeepsToTheKeysOwnRequests(t *testing.T) {
	h := lookupHandler(t, billedAnswer(t))
	id := sentHeaders(serveClient(h, http.MethodPost, "/v1/messages", "sk-lookup-mine", lookupTestBody)).Get("X-Request-Id")

	other := serveClient(h, http.MethodGet, "/v1/requests/"+id, "sk-lookup-other", "")
	unknown := serveClient(h, http.MethodGet, "/v1/requests/req_000000000000000000000000", "sk-lookup-other", "")
	lookedUp(t, other, http.StatusNotFound)
	lookedUp(t, unknown, http.StatusNotFound)
	if strings.ReplaceAll(other.Body.String(), id, "ID") != strings.ReplaceAll(unknown.Body.String(), "req_000000000000000000000000", "ID") {
		t.Fatalf("another key's request reads differently from an unknown one:\n%s\n%s", other.Body, unknown.Body)
	}
	for _, key := range []string{"", "sk-wrong"} {
		lookedUp(t, serveClient(h, http.MethodGet, "/v1/requests/"+id, key, ""), http.StatusUnauthorized)
	}
	//! Without an API key check the same rules hold: no key, no request.
	off := false
	if err := config.UpdateSettingsPatch(&off, ""); err != nil {
		t.Fatal(err)
	}
	keyless := sentHeaders(serveClient(h, http.MethodPost, "/v1/messages", "", lookupTestBody)).Get("X-Request-Id")
	lookedUp(t, serveClient(h, http.MethodGet, "/v1/requests/"+keyless, "", ""), http.StatusUnauthorized)
	lookedUp(t, serveClient(h, http.MethodGet, "/v1/requests/"+keyless, "sk-lookup-mine", ""), http.StatusNotFound)
	lookedUp(t, serveRegionTestAdmin(h, http.MethodGet, "/admin/api/observe/requests/"+keyless, ""), http.StatusOK)

	noAdmin := httptest.NewRecorder()
	h.ServeHTTP(noAdmin, httptest.NewRequest(http.MethodGet, "/admin/api/observe/requests/"+id, nil))
	lookedUp(t, noAdmin, http.StatusUnauthorized)
	missing := lookedUp(t, serveRegionTestAdmin(h, http.MethodGet, "/admin/api/observe/requests/req_none", ""), http.StatusNotFound)
	if missing["code"] != codeRequestNotFound {
		t.Fatalf("admin 404: %v", missing)
	}
	if rec := serveClient(h, http.MethodPost, "/v1/requests/"+id, "sk-lookup-mine", "{}"); rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("POST = %d", rec.Code)
	}
}

func TestRequestLookupNeverMatchesRowsWithoutAnID(t *testing.T) {
	h := lookupHandler(t, billedAnswer(t))
	getObserveStore().RecordRequest("only", "a@example.com", "claude-haiku-4.5", 1, 1, 9, true, 200, "")
	for _, path := range []string{"", "%20"} {
		lookedUp(t, serveRegionTestAdmin(h, http.MethodGet, "/admin/api/observe/requests/"+path, ""), http.StatusNotFound)
		lookedUp(t, serveClient(h, http.MethodGet, "/v1/requests/"+path, "sk-lookup-mine", ""), http.StatusNotFound)
	}
}

func TestRequestLookupWorksForAKeyThatUsedUpItsCredits(t *testing.T) {
	h := lookupHandler(t, billedAnswer(t))
	addTestKey(t, config.ApiKeyEntry{Name: "small", Key: "sk-lookup-small", CreditLimit: 0.2})
	id := sentHeaders(serveClient(h, http.MethodPost, "/v1/messages", "sk-lookup-small", lookupTestBody)).Get("X-Request-Id")
	refused := serveClient(h, http.MethodPost, "/v1/messages", "sk-lookup-small", lookupTestBody)
	//! A key is switched off when it reaches its limit.
	lookedUp(t, refused, http.StatusUnauthorized)
	if got := lookedUp(t, serveClient(h, http.MethodGet, "/v1/requests/"+id, "sk-lookup-small", ""), http.StatusOK); got["credits"] != lookupTestCredits {
		t.Fatalf("%v", got)
	}
	failed := lookedUp(t, serveClient(h, http.MethodGet, "/v1/requests/"+sentHeaders(refused).Get("X-Request-Id"), "sk-lookup-small", ""), http.StatusOK)
	if failed["success"] != false || failed["status"] != 401.0 || failed["credits"] != 0.0 {
		t.Fatalf("a refused request: %v", failed)
	}
}

func TestRequestLookupSaysWhenARequestStillRuns(t *testing.T) {
	asked, release := make(chan struct{}), make(chan struct{})
	h := lookupHandler(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(answerFrame(t, "Hello."))
		w.(http.Flusher).Flush()
		close(asked)
		<-release
		_, _ = w.Write(awsEventStreamFrame(t, "messageStopEvent", map[string]interface{}{"stopReason": "END_TURN"}))
		_, _ = w.Write(awsEventStreamFrame(t, "meteringEvent", map[string]interface{}{"usage": 0.25}))
	})
	done := make(chan *httptest.ResponseRecorder)
	go func() { done <- serveClient(h, http.MethodPost, "/v1/messages", "sk-lookup-mine", lookupTestBody) }()
	<-asked
	requestsInProgress.mu.Lock()
	id := ""
	for running := range requestsInProgress.running {
		id = running
	}
	requestsInProgress.mu.Unlock()

	for _, rec := range []*httptest.ResponseRecorder{
		serveClient(h, http.MethodGet, "/v1/requests/"+id, "sk-lookup-mine", ""),
		serveRegionTestAdmin(h, http.MethodGet, "/admin/api/observe/requests/"+id, ""),
	} {
		if got := lookedUp(t, rec, http.StatusAccepted); got["state"] != "running" || got["requestId"] != id || len(got) != 2 {
			t.Fatalf("%v", got)
		}
	}
	lookedUp(t, serveClient(h, http.MethodGet, "/v1/requests/"+id, "sk-lookup-other", ""), http.StatusNotFound)

	close(release)
	if got := sentHeaders(<-done).Get("X-Request-Id"); got != id {
		t.Fatalf("the reply carries %q, looked up %q", got, id)
	}
	if got := lookedUp(t, serveClient(h, http.MethodGet, "/v1/requests/"+id, "sk-lookup-mine", ""), http.StatusOK); got["state"] != "done" || got["credits"] != 0.25 {
		t.Fatalf("%v", got)
	}
	if _, running := requestsInProgress.runningKey(id); running {
		t.Fatal("a finished request still counts as running")
	}
}

// The row is written before a refused try's credits are added to it, so the cost is final only
// once the handler has returned.
func TestRequestLookupWaitsForTheHandlerOfALoggedRequest(t *testing.T) {
	h := lookupHandler(t, billedAnswer(t))
	id := sentHeaders(serveClient(h, http.MethodPost, "/v1/messages", "sk-lookup-mine", lookupTestBody)).Get("X-Request-Id")
	rec, _, err := loadRequestByRequestID(id)
	if err != nil {
		t.Fatal(err)
	}
	vars := &responseHeaderVars{requestID: id}
	vars.keyID = rec.APIKeyID
	stop := requestsInProgress.start(vars)
	lookedUp(t, serveClient(h, http.MethodGet, "/v1/requests/"+id, "sk-lookup-mine", ""), http.StatusAccepted)
	lookedUp(t, serveClient(h, http.MethodGet, "/v1/requests/"+id, "sk-lookup-other", ""), http.StatusNotFound)
	stop()
	lookedUp(t, serveClient(h, http.MethodGet, "/v1/requests/"+id, "sk-lookup-mine", ""), http.StatusOK)
}

func TestRequestLookupSaysWhenCreditsMayStillCome(t *testing.T) {
	setCutBillingGrace(t, 5*time.Second)
	upstream := newHeldTrailerUpstream()
	h := lookupHandler(t, upstream.handler(t))
	id := sentHeaders(serveClient(h, http.MethodPost, "/v1/messages", "sk-lookup-mine", strings.Replace(lookupTestBody, "100", "8", 1))).Get("X-Request-Id")
	read := func() map[string]interface{} {
		return lookedUp(t, serveClient(h, http.MethodGet, "/v1/requests/"+id, "sk-lookup-mine", ""), http.StatusOK)
	}
	if got := read(); got["state"] != "done" || got["creditsPending"] != true || got["credits"] != 0.0 {
		t.Fatalf("before the billing event: %v", got)
	}
	close(upstream.release)
	waitFor(t, "the final credits", func() bool { return read()["creditsPending"] == false })
	if got := read(); got["credits"] != cutBillingCredits {
		t.Fatalf("after the billing event: %v", got)
	}
}

func TestRequestLookupShowsTheModelThatAnswered(t *testing.T) {
	var asked []string
	h := refusingHandler(t, "", false, &asked)
	requireKeys(t)
	addTestKey(t, config.ApiKeyEntry{Name: "mine", Key: "sk-lookup-mine"})
	setTestResponseHeaders(t, config.ResponseHeaderRule{Name: "X-Request-Id", Value: "{request_id}", Enabled: true})
	sent := serveClient(h, http.MethodPost, "/v1/messages", "sk-lookup-mine", `{"model":"claude-sonnet-4.5","max_tokens":100,"messages":[{"role":"user","content":"hi"}]}`)
	got := lookedUp(t, serveClient(h, http.MethodGet, "/v1/requests/"+sentHeaders(sent).Get("X-Request-Id"), "sk-lookup-mine", ""), http.StatusOK)
	if got["model"] != fallbackTestModel || got["refusedModel"] != "claude-sonnet-4.5" || got["tries"] != 2.0 {
		t.Fatalf("%v", got)
	}
}

func TestRequestLookupReadsAnIndex(t *testing.T) {
	lookupHandler(t, billedAnswer(t))
	d, err := db.Read()
	if err != nil {
		t.Fatal(err)
	}
	var id, parent, unused int
	var plan string
	if err := d.QueryRow(`EXPLAIN QUERY PLAN SELECT id FROM requests WHERE request_id = ? ORDER BY id DESC LIMIT 1`, "req_1").Scan(&id, &parent, &unused, &plan); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(plan, "idx_requests_request_id") {
		t.Fatalf("plan: %s", plan)
	}
}
