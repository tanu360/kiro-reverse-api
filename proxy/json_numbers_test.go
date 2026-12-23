package proxy

import (
	"net/http"
	"strings"
	"testing"
	"time"
)

const bigTestID = "9007199254740993"

// TestToolArgumentsKeepLargeNumbers: a 64-bit ID must reach the client and Kiro digit for digit.
func TestToolArgumentsKeepLargeNumbers(t *testing.T) {
	h := newResponsesTestHandler(t, toolStreamUpstream(t, "Write", `{"id":`+bigTestID+`}`, "TOOL_USE", true))
	for _, tc := range []struct{ path, body string }{
		{"/v1/messages", claudeWriteBody},
		{"/v1/chat/completions", chatWriteBody},
		{"/v1/responses", respWriteBody},
	} {
		for _, body := range []string{tc.body, strings.Replace(tc.body, `"stream":true`, `"stream":false`, 1)} {
			if rec := postJSON(h, tc.path, body); !strings.Contains(rec.Body.String(), bigTestID) {
				t.Errorf("%s: %s", tc.path, rec.Body)
			}
		}
	}

	var bodies []string
	h = newResponsesTestHandler(t, kiroRequestBodies(t, &bodies, func(_ int, w http.ResponseWriter) { writeKiroTextResponse(t, w, "ok") }))
	for path, body := range map[string]string{
		"/v1/messages": `{"model":"claude-sonnet-4.5","max_tokens":100,"tools":[{"name":"Write","input_schema":{"type":"object"}}],"messages":[
			{"role":"user","content":"go"},
			{"role":"assistant","content":[{"type":"tool_use","id":"t1","name":"Write","input":{"id":` + bigTestID + `}}]},
			{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"done"}]}]}`,
		"/v1/chat/completions": `{"model":"claude-sonnet-4.5","tools":[{"type":"function","function":{"name":"Write","parameters":{"type":"object"}}}],"messages":[
			{"role":"user","content":"go"},
			{"role":"assistant","tool_calls":[{"id":"t1","type":"function","function":{"name":"Write","arguments":"{\"id\":` + bigTestID + `}"}}]},
			{"role":"tool","tool_call_id":"t1","content":"done"}]}`,
	} {
		bodies = nil
		if rec := postJSON(h, path, body); len(bodies) != 1 || !strings.Contains(bodies[0], bigTestID) {
			t.Errorf("%s history: %s\nKiro got %v", path, rec.Body, bodies)
		}
	}
}

func TestUnmarshalExactKeepsTheErrorsOfUnmarshal(t *testing.T) {
	var v map[string]interface{}
	for body, want := range map[string]string{
		`{"a":`:     "unexpected end of JSON input",
		`{"a":1} x`: "after top-level value",
		`[1]`:       "cannot unmarshal array",
	} {
		if err := unmarshalExact([]byte(body), &v); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%s: %v", body, err)
		}
	}
	var req ClaudeRequest
	if err := unmarshalExact([]byte(`{"system":[{"type":"text","text":"x","cache_control":{"type":"ephemeral","ttl":3600}}]}`), &req); err != nil {
		t.Fatal(err)
	}
	control := req.System.([]interface{})[0].(map[string]interface{})["cache_control"].(map[string]interface{})
	if ttl, ok := parsePromptCacheTTLValue(control["ttl"]); !ok || ttl != time.Hour {
		t.Errorf("numeric ttl = %v, %v", ttl, ok)
	}
}
