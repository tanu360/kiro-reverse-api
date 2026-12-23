package proxy

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sync"

	"kiro-proxy/config"
	"kiro-proxy/db"
	"kiro-proxy/logger"
)

/*
 * What one request cost, by the ID its response carried ({request_id} in a response header).
 *
 *   GET /v1/requests/{id}                  with an API key: this key's own requests only.
 *   GET /admin/api/observe/requests/{id}   any request, with its account and attempts.
 *
 * A request is logged when its reply ends, and a reply cut at a limit can be billed a little
 * later, so an answer says how far the request is: "running" (202, nothing else is known yet) or
 * "done", with creditsPending while Kiro's billing event may still come.
 */

const (
	requestStateRunning = "running"
	requestStateDone    = "done"
)

// requestProgress knows the client requests the log does not have in full yet.
type requestProgress struct {
	mu sync.Mutex
	// running are the requests still being answered. Their API key is known once it is checked.
	running map[string]*responseHeaderVars
	// billing counts, by request, the cut replies whose billing event is still awaited.
	billing map[string]int
}

var requestsInProgress = requestProgress{running: map[string]*responseHeaderVars{}, billing: map[string]int{}}

// start notes the request vars belongs to until the returned func is called.
func (p *requestProgress) start(vars *responseHeaderVars) func() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.running[vars.requestID] = vars
	return func() {
		p.mu.Lock()
		defer p.mu.Unlock()
		delete(p.running, vars.requestID)
	}
}

// awaitBilling notes a cut reply of request id until the returned func is called.
func (p *requestProgress) awaitBilling(id string) func() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.billing[id]++
	return func() {
		p.mu.Lock()
		defer p.mu.Unlock()
		if p.billing[id]--; p.billing[id] <= 0 {
			delete(p.billing, id)
		}
	}
}

// runningKey returns the API key ID of a running request, "" when it has none or no key yet.
func (p *requestProgress) runningKey(id string) (string, bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	vars, ok := p.running[id]
	if !ok {
		return "", false
	}
	return vars.snapshot().keyID, true
}

func (p *requestProgress) awaitsBilling(id string) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.billing[id] > 0
}

// requestProgressView is the part of a lookup's answer that says how final the rest is.
type requestProgressView struct {
	State          string `json:"state"`
	CreditsPending bool   `json:"creditsPending"`
}

func loadRequestByRequestID(id string) (requestRecord, bool, error) {
	d, err := db.Read()
	if err != nil {
		return requestRecord{}, false, err
	}
	rec, err := scanRequestRow(d.QueryRow(`SELECT `+requestColumns+` FROM requests WHERE request_id = ? ORDER BY id DESC LIMIT 1`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return requestRecord{}, false, nil
	}
	return rec, err == nil, err
}

// lookUpRequest finds request id among those mayRead allows by API key ID. rec is only filled
// once the state is "done"; an empty state means there is no such request.
func lookUpRequest(id string, mayRead func(keyID string) bool) (view requestProgressView, rec requestRecord, err error) {
	//! Rows from before the log kept request IDs have an empty one.
	if id == "" {
		return view, rec, nil
	}
	//! Read before the log: a request leaves this list only after its row is written.
	keyID, running := requestsInProgress.runningKey(id)
	_, logged, err := loadRequestByRequestID(id)
	if err != nil {
		return view, rec, err
	}
	//! A row can be there before the credits of the request's earlier tries (a refused model's) are
	//! added to it, so the request counts as running until its handler has returned.
	if running || !logged {
		if running && mayRead(keyID) {
			view.State = requestStateRunning
		}
		return view, rec, nil
	}
	//! The row is read again after this check, so credits that arrive in between are either in it
	//! or announced as pending.
	view.CreditsPending = requestsInProgress.awaitsBilling(id)
	found, logged, err := loadRequestByRequestID(id)
	if err != nil || !logged || !mayRead(found.APIKeyID) {
		return requestProgressView{}, rec, err
	}
	view.State = requestStateDone
	return view, found, nil
}

// handleRequestLookup answers GET /v1/requests/{id} for the API key the request was made with.
// Like the user panel, it takes a key that is disabled, expired or over its limit: what a
// request cost matters most to a client that just used up its credits.
func (h *Handler) handleRequestLookup(w http.ResponseWriter, r *http.Request, id string) {
	if refuseMethod(w, r, errorShapeByHeader, http.MethodGet) {
		return
	}
	var entry *config.ApiKeyEntry
	if provided := extractProvidedKey(r); provided != "" {
		entry = config.FindApiKeyByValue(provided)
	}
	//! Requests made without a key have an empty key ID, which no key may match.
	if entry == nil || entry.ID == "" {
		sendModelsError(w, r, http.StatusUnauthorized, "authentication_error", "Invalid or missing API key")
		return
	}
	view, rec, err := lookUpRequest(id, func(keyID string) bool { return keyID == entry.ID })
	if err != nil {
		logger.Warnf("[RequestLookup] %v", err)
		sendModelsError(w, r, http.StatusInternalServerError, "api_error", "Internal error")
		return
	}
	switch view.State {
	case requestStateRunning:
		writeRunningRequest(w, id)
	case requestStateDone:
		writeRequestLookup(w, http.StatusOK, struct {
			userRequestView
			requestProgressView
			RefusedModel string `json:"refusedModel,omitempty"`
		}{userRequestFromRecord(rec), view, rec.RefusedModel})
	default:
		//! Another key's request gets the same answer, so an ID says nothing about other keys.
		sendModelsError(w, r, http.StatusNotFound, "not_found_error", fmt.Sprintf("no request %q of this API key is logged", id))
	}
}

// apiRequestLookup serves GET /admin/api/observe/requests/{id}, id being the client's request ID.
func (h *Handler) apiRequestLookup(w http.ResponseWriter, id string) {
	view, rec, err := lookUpRequest(id, func(string) bool { return true })
	if err != nil {
		writeInternalError(w, err)
		return
	}
	switch view.State {
	case requestStateRunning:
		writeRunningRequest(w, id)
	case requestStateDone:
		writeRequestLookup(w, http.StatusOK, struct {
			requestRecord
			requestProgressView
		}{rec, view})
	default:
		writeAdminError(w, http.StatusNotFound, codeRequestNotFound, "no request with this ID is logged")
	}
}

// writeRunningRequest answers for a request whose reply is not finished: only that it is known.
func writeRunningRequest(w http.ResponseWriter, id string) {
	writeRequestLookup(w, http.StatusAccepted, map[string]string{"requestId": id, "state": requestStateRunning})
}

func writeRequestLookup(w http.ResponseWriter, status int, view any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(view)
}
