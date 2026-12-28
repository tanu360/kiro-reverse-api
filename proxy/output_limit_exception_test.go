package proxy

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func outputLimitFrame(t *testing.T) []byte {
	t.Helper()
	return awsEventStreamFrameWithHeaders(t, map[string]string{
		":message-type":   "exception",
		":exception-type": "ContentLengthExceededException",
	}, map[string]interface{}{"message": "too long"})
}

// Kiro ends an answer at its output limit with an exception frame: the client keeps the
// answer and learns that it was cut, and nothing is generated twice.
func TestOutputLimitExceptionEndsTheAnswerAsCut(t *testing.T) {
	for _, tc := range []struct{ path, body, want string }{
		{"/v1/messages", `{"model":"claude-sonnet-4.5","max_tokens":50000,"messages":[{"role":"user","content":"hello"}]`, `"stop_reason":"max_tokens"`},
		{"/v1/chat/completions", `{"model":"claude-sonnet-4.5","messages":[{"role":"user","content":"hello"}]`, `"finish_reason":"length"`},
		{"/v1/responses", `{"model":"claude-sonnet-4.5","input":"hello"`, `"reason":"max_output_tokens"`},
	} {
		for _, stream := range []string{"false", "true"} {
			t.Run(tc.path+" stream="+stream, func(t *testing.T) {
				calls := 0
				h := newAttemptChainHandler(t, 1, func(w http.ResponseWriter, r *http.Request) {
					calls++
					_, _ = w.Write(awsEventStreamFrame(t, "assistantResponseEvent", map[string]interface{}{"content": "a long answer"}))
					_, _ = w.Write(outputLimitFrame(t))
				})
				rec := httptest.NewRecorder()
				h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, tc.path, strings.NewReader(tc.body+`,"stream":`+stream+`}`)))
				body := rec.Body.String()
				if rec.Code != http.StatusOK || calls != 1 || !strings.Contains(body, "a long answer") || !strings.Contains(body, tc.want) {
					t.Fatalf("status %d after %d calls: %s", rec.Code, calls, body)
				}
			})
		}
	}
}

func TestOutputLimitExceptionCutsAnOpenToolCall(t *testing.T) {
	stop, cut := "", 0
	err := parseFrames(t, &KiroStreamCallback{
		OnToolUse:    func(tu KiroToolUse) { t.Errorf("ran the unfinished call %+v", tu) },
		OnToolCut:    func(KiroToolInput) { cut++ },
		OnStopReason: func(reason string) { stop = reason },
	}, awsEventStreamFrame(t, "toolUseEvent", map[string]interface{}{"toolUseId": "t1", "name": "write", "input": `{"text":"unfin`}), outputLimitFrame(t))
	if err != nil || stop != "max_tokens" || cut != 1 {
		t.Fatalf("err %v, stop %q, cut %d", err, stop, cut)
	}
}

// With no answer to keep, an empty "max_tokens" reply would hide the failure.
func TestOutputLimitExceptionBeforeAnyOutputStaysAnError(t *testing.T) {
	if err := parseFrames(t, &KiroStreamCallback{}, outputLimitFrame(t)); err == nil {
		t.Fatal("an answer without output passed as finished")
	}
}
