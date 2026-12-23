package proxy

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

// Kiro's 400 for an image or a document is about what the request holds. It used to be asked
// for again on every endpoint, then on all of them once more with narrated tool history.
func TestAttachmentRejectionEndsAtTheFirstEndpoint(t *testing.T) {
	for reason, advice := range map[string]string{
		"IMAGE_FORMAT_UNSUPPORTED":     "this model takes no images, or the image is not PNG, JPEG, GIF or WebP.",
		"DOCUMENT_MODEL_NOT_SUPPORTED": "This model cannot read documents.",
		"IMAGE_MIME_MISMATCH":          "IMAGE_MIME_MISMATCH",
	} {
		h := newAttemptChainHandler(t, 3, http.NotFound)
		var calls atomic.Int32
		threeKiroEndpoints(t, func(w http.ResponseWriter, _ *http.Request) {
			calls.Add(1)
			http.Error(w, `{"message":"Not supported.","reason":"`+reason+`"}`, http.StatusBadRequest)
		})
		requests := map[string]func(http.ResponseWriter){
			"messages": func(w http.ResponseWriter) {
				h.handleClaudeNonStream(w, withRequestTrace(httptest.NewRequest(http.MethodPost, "/v1/messages", nil), requestEndpointClaude), payloadWithToolHistory(), "claude-sonnet-4.5", false, claudeThinkingResponseOptions{}, 1, nil, nil)
			},
			"chat": func(w http.ResponseWriter) {
				h.handleOpenAINonStream(w, withRequestTrace(httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil), requestEndpointOpenAI), payloadWithToolHistory(), "claude-sonnet-4.5", false, 1, nil)
			},
		}
		for api, request := range requests {
			calls.Store(0)
			rec := httptest.NewRecorder()
			request(rec)
			body := rec.Body.String()
			if rec.Code != http.StatusBadRequest || !strings.Contains(body, advice) || !strings.Contains(body, `"invalid_request_error"`) {
				t.Errorf("%s, %s: status %d body %s", reason, api, rec.Code, body)
			}
			if calls.Load() != 1 {
				t.Errorf("%s, %s: %d upstream calls, want 1", reason, api, calls.Load())
			}
		}
	}
}
