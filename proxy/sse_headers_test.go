package proxy

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Behind nginx a stream without X-Accel-Buffering: no arrives in one piece at the end.
func TestStreamsTellProxiesNotToBuffer(t *testing.T) {
	seedNativeModels(t, "claude-haiku-4.5")
	h := newStreamTestHandler(t, func(w http.ResponseWriter, _ *http.Request) {
		writeFrames(w, answerFrame(t, "hi"), meteringFrame(t))
	})
	requests := map[string]string{}
	for _, api := range inlineThinkingAPIs() {
		requests[api.name] = api.path + " " + api.body(true, false)
	}
	requests["messages with web search"] = "/v1/messages " + `{"model":"claude-haiku-4.5","max_tokens":64,"stream":true,"tools":[{"type":"web_search_20250305","name":"web_search"},{"name":"run","input_schema":{"type":"object"}}],"messages":[{"role":"user","content":"hi"}]}`
	for name, request := range requests {
		path, body, _ := strings.Cut(request, " ")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, path, strings.NewReader(body)))
		header := rec.Header()
		if rec.Code != http.StatusOK || header.Get("X-Accel-Buffering") != "no" || header.Get("Cache-Control") != "no-cache" || !strings.HasPrefix(header.Get("Content-Type"), "text/event-stream") {
			t.Errorf("%s: status %d headers %v", name, rec.Code, header)
		}
	}
}
