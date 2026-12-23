package proxy

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Every API logs why the reply ended, the effort the client asked for and the one Kiro got.
func TestRequestLogKeepsStopReasonAndEffort(t *testing.T) {
	message := `"messages":[{"role":"user","content":"hi"}]`
	claude := `{"model":"claude-sonnet-4.5","max_tokens":100,"output_config":{"effort":"max"},` + message
	search := `,"tools":[{"type":"web_search_20250305","name":"web_search"},{"name":"read","input_schema":{"type":"object"}}]`
	for name, tc := range map[string]struct{ path, body string }{
		"claude":            {"/v1/messages", claude},
		"claude web search": {"/v1/messages", claude + search},
		"chat":              {"/v1/chat/completions", `{"model":"claude-sonnet-4.5","reasoning_effort":"max",` + message},
		"responses":         {"/v1/responses", `{"model":"claude-sonnet-4.5","reasoning":{"effort":"max"},"input":"hi"`},
	} {
		for _, stream := range []string{"false", "true"} {
			t.Run(name+" stream="+stream, func(t *testing.T) {
				h := newResponsesTestHandler(t, func(w http.ResponseWriter, _ *http.Request) {
					writeKiroEvents(t, w, "CONTENT_FILTERED", awsEventStreamFrame(t, "assistantResponseEvent", map[string]interface{}{"content": "I can't help with that."}))
				})
				h.cachedModels = []ModelInfo{effortSchemaModel("claude-sonnet-4.5", "low", "high")}
				getObserveStore().Reset()
				rec := httptest.NewRecorder()
				h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, tc.path, strings.NewReader(tc.body+`,"stream":`+stream+`}`)))
				if rec.Code != http.StatusOK {
					t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
				}
				page := getObserveStore().RequestPage(requestQuery{Status: "refused"})
				if !page.Persistent || len(page.Requests) != 1 {
					t.Fatalf("refused page = %+v", page)
				}
				got := page.Requests[0]
				if got.StopReason != "refusal" || got.Effort != "max" || got.EffortSent != "high" {
					t.Fatalf("stop %q, effort %q, sent %q", got.StopReason, got.Effort, got.EffortSent)
				}
			})
		}
	}
}

func TestRefusedFilterLeavesOtherRequestsOut(t *testing.T) {
	stop := ""
	h := newResponsesTestHandler(t, func(w http.ResponseWriter, _ *http.Request) {
		writeKiroEvents(t, w, stop, awsEventStreamFrame(t, "assistantResponseEvent", map[string]interface{}{"content": "ok"}))
	})
	getObserveStore().Reset()
	for _, stop = range []string{"END_TURN", "", "refusal"} {
		if rec := postResponses(h, `{"model":"claude-sonnet-4.5","input":"hi"}`); rec.Code != http.StatusOK {
			t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
		}
	}
	rec := httptest.NewRecorder()
	h.apiObserveRecentRequests(rec, httptest.NewRequest(http.MethodGet, "/admin/api/observe/recent-requests?sort=time&order=asc", nil))
	var page requestPage
	if err := json.Unmarshal(rec.Body.Bytes(), &page); err != nil {
		t.Fatal(err)
	}
	var stops []string
	for _, r := range page.Requests {
		stops = append(stops, r.StopReason)
	}
	//! A reply without a stop reason stays unknown; it must not read as end_turn.
	if got := strings.Join(stops, ","); got != "end_turn,,refusal" {
		t.Fatalf("stop reasons = %q", got)
	}
	for _, page := range []requestPage{
		getObserveStore().RequestPage(requestQuery{Status: "refused"}),
		getObserveStore().memoryRequestPage(normalizeRequestQuery(requestQuery{Status: "refused"})),
	} {
		if page.Total != 1 || page.Requests[0].StopReason != "refusal" {
			t.Fatalf("persistent=%v: %+v", page.Persistent, page.Requests)
		}
	}
}

func TestLoggedStopReason(t *testing.T) {
	for raw, want := range map[string]string{
		"":                     "",
		"END_TURN":             "end_turn",
		"stop":                 "end_turn",
		"TOOL_USE":             "tool_use",
		"tool_calls":           "tool_use",
		"max_output_tokens":    "max_tokens",
		"guardrail_intervened": "refusal",
		"stop_sequence":        "stop_sequence",
		"SOMETHING_NEW":        "something_new",
		stopRepetition:         stopRepetition,
	} {
		if got := loggedStopReason(raw); got != want {
			t.Errorf("%q = %q, want %q", raw, got, want)
		}
	}
	if got := loggedWord(strings.Repeat("é", 40)); len(got) != 40 {
		t.Errorf("a long word is %d bytes", len(got))
	}
}
