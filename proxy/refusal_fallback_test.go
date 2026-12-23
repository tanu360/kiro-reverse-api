package proxy

import (
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"kiro-proxy/config"
)

const fallbackTestModel = "claude-haiku-4.5"

// newFallbackHandler answers with upstream, on an account that serves both test models.
func newFallbackHandler(t *testing.T, upstream http.HandlerFunc) *Handler {
	t.Helper()
	h := newResponsesTestHandler(t, upstream)
	if err := config.UpdateRefusalFallbackModel(" " + fallbackTestModel + " "); err != nil {
		t.Fatal(err)
	}
	h.pool.SetModelList("responses-account", []string{"claude-sonnet-4.5", fallbackTestModel})
	t.Cleanup(func() { h.pool.SetModelList("responses-account", nil) })
	getObserveStore().Reset()
	return h
}

// refusingHandler serves claude-sonnet-4.5, which refuses after saying said, and
// claude-haiku-4.5, which answers "Sure." or refuses too. asked lists the models Kiro was asked.
func refusingHandler(t *testing.T, said string, alsoFallback bool, asked *[]string) *Handler {
	t.Helper()
	return newFallbackHandler(t, func(w http.ResponseWriter, r *http.Request) {
		model := requestedKiroModel(t, r)
		*asked = append(*asked, model)
		if model != fallbackTestModel || alsoFallback {
			var frames [][]byte
			if said != "" {
				frames = append(frames, awsEventStreamFrame(t, "assistantResponseEvent", map[string]interface{}{"content": said}))
			}
			writeKiroEvents(t, w, "CONTENT_FILTERED", frames...)
			return
		}
		writeKiroEvents(t, w, "END_TURN", awsEventStreamFrame(t, "assistantResponseEvent", map[string]interface{}{"content": "Sure."}))
	})
}

func eachRefusableRequest(t *testing.T, run func(t *testing.T, path, body string, stream bool)) {
	message := `{"model":"claude-sonnet-4.5","messages":[{"role":"user","content":"hi"}],"max_tokens":100`
	for name, tc := range map[string]struct{ path, body string }{
		"claude":            {"/v1/messages", message},
		"claude web search": {"/v1/messages", message + `,"tools":[{"type":"web_search_20250305","name":"web_search"},{"name":"read","input_schema":{"type":"object"}}]`},
		"chat":              {"/v1/chat/completions", message},
		"responses":         {"/v1/responses", `{"model":"claude-sonnet-4.5","input":"hi"`},
	} {
		t.Run(name, func(t *testing.T) { run(t, tc.path, tc.body+`}`, false) })
		t.Run(name+" stream", func(t *testing.T) { run(t, tc.path, tc.body+`,"stream":true}`, true) })
	}
}

func onlyLoggedRequest(t *testing.T) requestRecord {
	t.Helper()
	page := getObserveStore().RequestPage(requestQuery{})
	if len(page.Requests) != 1 {
		t.Fatalf("%d requests logged, want 1", len(page.Requests))
	}
	return page.Requests[0]
}

func TestRefusedTurnIsAnsweredByTheFallbackModel(t *testing.T) {
	eachRefusableRequest(t, func(t *testing.T, path, body string, _ bool) {
		var asked []string
		h := refusingHandler(t, "", false, &asked)
		rec := postJSON(h, path, body)
		reply := rec.Body.String()
		if rec.Code != http.StatusOK || !slices.Equal(asked, []string{"claude-sonnet-4.5", fallbackTestModel}) {
			t.Fatalf("status %d, asked %v: %s", rec.Code, asked, reply)
		}
		if !strings.Contains(reply, "Sure.") || !strings.Contains(reply, `"model":"`+fallbackTestModel+`"`) || strings.Contains(reply, "claude-sonnet-4.5") {
			t.Fatalf("the reply does not come from the fallback model alone: %s", reply)
		}
		if n := strings.Count(reply, "event: message_start"); n > 1 {
			t.Fatalf("%d message_start events", n)
		}
		if got := rec.Header().Get(refusedModelHeader); (got == "claude-sonnet-4.5") == strings.HasPrefix(reply, "event: ping") {
			t.Fatalf("%s = %q on a reply that starts %.20q", refusedModelHeader, got, reply)
		}
		row := onlyLoggedRequest(t)
		if row.RefusedModel != "claude-sonnet-4.5" || row.Model != fallbackTestModel || row.StopReason != "end_turn" || !row.Success {
			t.Fatalf("logged model %q, stop %q, success %t", row.Model, row.StopReason, row.Success)
		}
		//! Both turns were billed 0.01.
		if math.Abs(row.Credits-0.02) > 1e-9 {
			t.Fatalf("credits = %v, want both turns' 0.02", row.Credits)
		}
		if len(row.Attempts) != 2 || row.Attempts[0].Success || row.Attempts[0].ErrorType != errorTypeRefusal || !strings.Contains(row.Attempts[0].Message, "claude-sonnet-4.5, asked again of claude-haiku-4.5") || !row.Attempts[1].Success {
			t.Fatalf("attempts = %+v", row.Attempts)
		}
	})
}

func TestRefusalFallbackIsUsedOnce(t *testing.T) {
	eachRefusableRequest(t, func(t *testing.T, path, body string, _ bool) {
		var asked []string
		h := refusingHandler(t, "", true, &asked)
		if rec := postJSON(h, path, body); rec.Code != http.StatusOK || len(asked) != 2 {
			t.Fatalf("status %d, asked %v", rec.Code, asked)
		}
		if row := onlyLoggedRequest(t); row.Model != fallbackTestModel || row.StopReason != "refusal" {
			t.Fatalf("logged model %q, stop %q", row.Model, row.StopReason)
		}
	})
}

// A stream that showed text keeps its refusal; a buffered reply showed nothing yet.
func TestRefusalFallbackNeedsAnUnseenReply(t *testing.T) {
	eachRefusableRequest(t, func(t *testing.T, path, body string, stream bool) {
		var asked []string
		h := refusingHandler(t, "I was about to say something.", false, &asked)
		reply := postJSON(h, path, body).Body.String()
		buffered := !stream || strings.Contains(body, "web_search")
		if want := map[bool]int{true: 2, false: 1}[buffered]; len(asked) != want {
			t.Fatalf("asked %v, want %d models: %s", asked, want, reply)
		}
		if strings.Contains(reply, "about to say") == buffered {
			t.Fatalf("wrong reply: %s", reply)
		}
	})
}

func TestRefusalStandsWithoutAUsableFallback(t *testing.T) {
	for name, setup := range map[string]func(t *testing.T, h *Handler, r *http.Request) *http.Request{
		"off": func(t *testing.T, _ *Handler, r *http.Request) *http.Request {
			_ = config.UpdateRefusalFallbackModel("")
			return r
		},
		"same model": func(t *testing.T, _ *Handler, r *http.Request) *http.Request {
			_ = config.UpdateRefusalFallbackModel("Claude-Sonnet-4.5")
			return r
		},
		"no account serves it": func(t *testing.T, h *Handler, r *http.Request) *http.Request {
			h.pool.SetModelList("responses-account", []string{"claude-sonnet-4.5"})
			return r
		},
		"its only account is cooling down": func(t *testing.T, h *Handler, r *http.Request) *http.Request {
			h.pool.SetModelList("responses-account", []string{"claude-sonnet-4.5"})
			if err := config.AddAccount(config.Account{ID: "fallback-only", Enabled: true, AccessToken: "t", ExpiresAt: time.Now().Add(time.Hour).Unix()}); err != nil {
				t.Fatal(err)
			}
			h.pool.Reload()
			h.pool.SetModelList("fallback-only", []string{fallbackTestModel})
			h.pool.RecordQuotaError("fallback-only", time.Hour)
			t.Cleanup(func() { h.pool.RecordSuccess("fallback-only"); h.pool.SetModelList("fallback-only", nil) })
			return r
		},
		"the key may not use it": func(t *testing.T, _ *Handler, r *http.Request) *http.Request {
			key, err := config.AddApiKey(config.ApiKeyEntry{Key: "sk-refusal-fallback", Enabled: true, AllowedModels: []string{"claude-sonnet-4.5"}})
			if err != nil {
				t.Fatal(err)
			}
			return withApiKeyContext(r, &key)
		},
		"the prompt does not fit it": func(t *testing.T, _ *Handler, r *http.Request) *http.Request {
			upstreamContextWindows.Store(fallbackTestModel, 1)
			t.Cleanup(func() { upstreamContextWindows.Delete(fallbackTestModel) })
			return r
		},
	} {
		t.Run(name, func(t *testing.T) {
			var asked []string
			h := refusingHandler(t, "", false, &asked)
			r := withRequestTrace(httptest.NewRequest(http.MethodPost, "/v1/messages", strings.NewReader(`{"model":"claude-sonnet-4.5","max_tokens":100,"messages":[{"role":"user","content":"hi"}]}`)), requestEndpointClaude)
			rec := httptest.NewRecorder()
			h.handleClaudeMessages(rec, setup(t, h, r))
			if len(asked) != 1 || rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"stop_reason":"refusal"`) {
				t.Fatalf("asked %v, status %d: %s", asked, rec.Code, rec.Body)
			}
		})
	}
}

func TestRefusalFallbackSetting(t *testing.T) {
	if err := config.Init(tempDBPath(t)); err != nil {
		t.Fatal(err)
	}
	config.SetPassword("admin-password")
	h := newHandlerWithoutBackgroundForTest(t)
	if rec := serveRegionTestAdmin(h, http.MethodGet, "/admin/api/settings", ""); !strings.Contains(rec.Body.String(), `"refusalFallbackModel":""`) {
		t.Fatalf("on by default: %s", rec.Body)
	}
	if rec := serveRegionTestAdmin(h, http.MethodPost, "/admin/api/settings", `{"refusalFallbackModel":" claude-opus-5 "}`); rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	if rec := serveRegionTestAdmin(h, http.MethodGet, "/admin/api/settings", ""); !strings.Contains(rec.Body.String(), `"refusalFallbackModel":"claude-opus-5"`) {
		t.Fatalf("not saved: %s", rec.Body)
	}
}

func requestedKiroModel(t *testing.T, r *http.Request) string {
	var payload KiroPayload
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		t.Errorf("read the upstream request: %v", err)
	}
	return currentMessageModelID(&payload)
}

// The fallback's own failure ends an open Claude stream with an error event, and any other
// reply with a real status.
func TestFailingFallbackModelIsAnError(t *testing.T) {
	eachRefusableRequest(t, func(t *testing.T, path, body string, stream bool) {
		h := newFallbackHandler(t, func(w http.ResponseWriter, r *http.Request) {
			if requestedKiroModel(t, r) == fallbackTestModel {
				http.Error(w, `{"message":"Input is too long."}`, http.StatusBadRequest)
				return
			}
			writeKiroEvents(t, w, "CONTENT_FILTERED")
		})
		rec := postJSON(h, path, body)
		if stream && path == "/v1/messages" && !strings.Contains(body, "web_search") {
			events := readSSEEvents(t, rec.Body.Bytes())
			if rec.Code != http.StatusOK || len(events) != 2 || events[0].name != "ping" || events[1].name != "error" {
				t.Fatalf("status %d: %s", rec.Code, rec.Body)
			}
		} else if rec.Code != http.StatusBadRequest {
			t.Fatalf("status %d, want 400: %s", rec.Code, rec.Body)
		}
		if row := onlyLoggedRequest(t); row.Success || row.Model != fallbackTestModel || row.RefusedModel != "claude-sonnet-4.5" || row.Credits != 0.01 {
			t.Fatalf("row = %+v", row)
		}
	})
}

// Kiro words a model the account may not use as a refusal. That is the account's fault, and the
// fallback model must not hide it.
func TestFallbackLeavesARestrictedModelToOtherAccounts(t *testing.T) {
	eachRefusableRequest(t, func(t *testing.T, path, body string, _ bool) {
		var asked []string
		h := newFallbackHandler(t, func(w http.ResponseWriter, r *http.Request) {
			asked = append(asked, requestedKiroModel(t, r))
			_, _ = w.Write(refusalFrame(t, "", restrictedModelText+"."))
		})
		postJSON(h, path, body)
		if len(asked) == 0 || slices.Contains(asked, fallbackTestModel) {
			t.Fatalf("asked %v", asked)
		}
	})
}

func TestFallbackBillsBothTurnsToTheKeyAndTheAccount(t *testing.T) {
	var asked []string
	h := refusingHandler(t, "", false, &asked)
	key, err := config.AddApiKey(config.ApiKeyEntry{Key: "sk-refusal-fallback", Enabled: true, AllowedModels: []string{"claude-sonnet-4.5", fallbackTestModel}})
	if err != nil {
		t.Fatal(err)
	}
	required := true
	if err := config.UpdateSettingsPatchGuarded(&required, ""); err != nil {
		t.Fatal(err)
	}
	before := h.pool.GetByID("responses-account").TotalCredits
	req := httptest.NewRequest(http.MethodPost, "/v1/messages", strings.NewReader(`{"model":"claude-sonnet-4.5","max_tokens":100,"messages":[{"role":"user","content":"hi"}]}`))
	req.Header.Set("Authorization", "Bearer "+key.Key)
	h.ServeHTTP(httptest.NewRecorder(), req)
	if got := config.GetApiKeyEntry(key.ID).CreditsUsed; math.Abs(got-0.02) > 1e-9 {
		t.Fatalf("key credits = %v", got)
	}
	if got := h.pool.GetByID("responses-account").TotalCredits - before; math.Abs(got-0.02) > 1e-9 {
		t.Fatalf("account credits = %v", got)
	}
}

// Kiro's refusal can come in parts; one that names no category must not hide the one before it.
func TestRefusalCategorySurvivesALaterPart(t *testing.T) {
	calls := 0
	h := newFallbackHandler(t, func(w http.ResponseWriter, r *http.Request) {
		calls++
		part := func(key, value string) []byte {
			return awsEventStreamFrame(t, "metadataEvent", map[string]interface{}{
				"stopDetails": map[string]interface{}{"refusal": map[string]interface{}{key: value}},
			})
		}
		writeKiroEvents(t, w, "CONTENT_FILTERED", part("category", "BIO"), part("explanation", "No."))
	})
	r := httptest.NewRequest(http.MethodPost, "/v1/messages", strings.NewReader(`{"model":"claude-sonnet-4.5","max_tokens":100,"messages":[{"role":"user","content":"hi"}]}`))
	rec := httptest.NewRecorder()
	h.handleClaudeMessages(rec, withRequestTrace(r, requestEndpointClaude))
	if calls != 1 || rec.Header().Get(refusedModelHeader) != "" {
		t.Fatalf("a bio refusal was asked again: %d calls, %s", calls, rec.Body)
	}
}

func TestRefusalFallbackDependsOnTheCategory(t *testing.T) {
	for category, wantAsked := range map[string]int{"": 2, "CYBER": 2, "BIO": 1, "CBRN": 1, "something_new": 1} {
		var asked []string
		h := newFallbackHandler(t, func(w http.ResponseWriter, r *http.Request) {
			model := requestedKiroModel(t, r)
			asked = append(asked, model)
			if model == fallbackTestModel {
				writeKiroEvents(t, w, "END_TURN", awsEventStreamFrame(t, "assistantResponseEvent", map[string]interface{}{"content": "Sure."}))
				return
			}
			writeFrames(w, awsEventStreamFrame(t, "metadataEvent", map[string]interface{}{
				"stopReason":  "CONTENT_FILTERED",
				"stopDetails": map[string]interface{}{"refusal": map[string]interface{}{"category": category}},
			}), meteringFrame(t))
		})
		r := httptest.NewRequest(http.MethodPost, "/v1/messages", strings.NewReader(`{"model":"claude-sonnet-4.5","max_tokens":100,"messages":[{"role":"user","content":"hi"}]}`))
		rec := httptest.NewRecorder()
		h.handleClaudeMessages(rec, withRequestTrace(r, requestEndpointClaude))
		if len(asked) != wantAsked || strings.Contains(rec.Body.String(), `"stop_reason":"refusal"`) != (wantAsked == 1) {
			t.Errorf("%q: asked %v: %s", category, asked, rec.Body)
		}
	}
}
