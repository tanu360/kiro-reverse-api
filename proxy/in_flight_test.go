package proxy

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type panickingWriter struct{ *httptest.ResponseRecorder }

func (panickingWriter) Write([]byte) (int, error) { panic("client writer broke") }

// Every request is counted on its account while Kiro serves it and never after it ended.
func TestRequestsInFlightReturnToZero(t *testing.T) {
	const account = "responses-account"
	chat := `{"model":"claude-sonnet-4.5","messages":[{"role":"user","content":"hi"}]`
	claude := `{"model":"claude-sonnet-4.5","max_tokens":100,"messages":[{"role":"user","content":"hi"}]`
	for name, tc := range map[string]struct {
		path, body string
		status     int
		writer     func(*httptest.ResponseRecorder) http.ResponseWriter
		gone       bool
	}{
		"claude":           {path: "/v1/messages", body: claude + `}`},
		"claude stream":    {path: "/v1/messages", body: claude + `,"stream":true}`},
		"chat":             {path: "/v1/chat/completions", body: chat + `}`},
		"chat stream":      {path: "/v1/chat/completions", body: chat + `,"stream":true}`},
		"responses":        {path: "/v1/responses", body: `{"model":"claude-sonnet-4.5","input":"hi"}`},
		"responses stream": {path: "/v1/responses", body: `{"model":"claude-sonnet-4.5","input":"hi","stream":true}`},
		"compaction":       {path: "/v1/responses", body: compactionBody(true, false, compactionHistory)},
		"web search loop":  {path: "/v1/messages", body: claude + `,"tools":[{"type":"web_search_20250305","name":"web_search"}]}`},
		"upstream error":   {path: "/v1/messages", body: claude + `}`, status: http.StatusInternalServerError},
		"client gone":      {path: "/v1/messages", body: claude + `,"stream":true}`, gone: true},
		"panic": {path: "/v1/messages", body: claude + `,"stream":true}`, writer: func(rec *httptest.ResponseRecorder) http.ResponseWriter {
			return panickingWriter{rec}
		}},
	} {
		t.Run(name, func(t *testing.T) {
			var h *Handler
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			served, during := 0, 0
			h = newResponsesTestHandler(t, func(w http.ResponseWriter, r *http.Request) {
				served++
				during = max(during, h.pool.InFlight(account))
				if tc.gone {
					//! The server sees the client leave only once the body is read.
					_, _ = io.Copy(io.Discard, r.Body)
					cancel()
					<-r.Context().Done()
					return
				}
				if tc.status != 0 {
					w.WriteHeader(tc.status)
					return
				}
				writeKiroTextResponse(t, w, "hello")
			})
			rec := httptest.NewRecorder()
			var w http.ResponseWriter = rec
			if tc.writer != nil {
				w = tc.writer(rec)
			}
			func() {
				defer func() { _ = recover() }()
				h.ServeHTTP(w, httptest.NewRequest(http.MethodPost, tc.path, strings.NewReader(tc.body)).WithContext(ctx))
			}()
			if served == 0 || during != 1 {
				t.Fatalf("%d upstream calls, %d in flight during them, want 1 (body %s)", served, during, rec.Body.String())
			}
			if n := h.pool.InFlight(account); n != 0 {
				t.Fatalf("%d requests still counted after the end", n)
			}
		})
	}
}
