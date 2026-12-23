package proxy

import (
	"encoding/json"
	"net/http"
	"testing"
)

func TestResolveThinkingWithReasoningEffortFallback(t *testing.T) {
	if resolveThinkingWithEffort(true, "minimal") {
		t.Fatalf("minimal effort should disable thinking fallback")
	}
	if !resolveThinkingWithEffort(false, "low") {
		t.Fatalf("low effort should enable thinking fallback")
	}
	if resolveThinkingWithEffort(false, "") {
		t.Fatalf("empty effort should preserve current thinking state")
	}
}

func TestApplyReasoningEffortUsesSupportedModelSchema(t *testing.T) {
	h := &Handler{
		cachedModels: []ModelInfo{{
			ModelId: "claude-opus-4.8",
			AdditionalModelRequestFieldsSchema: map[string]interface{}{
				"properties": map[string]interface{}{
					"output_config": map[string]interface{}{
						"properties": map[string]interface{}{
							"effort": map[string]interface{}{
								"enum": []interface{}{"low", "high"},
							},
						},
					},
				},
			},
		}},
	}
	payload := &KiroPayload{}
	h.applyReasoningEffort(payload, "claude-opus-4.8", "xhigh")

	outputConfig, ok := payload.AdditionalModelRequestFields["output_config"].(map[string]interface{})
	if !ok {
		t.Fatalf("expected output_config in additional model request fields, got %#v", payload.AdditionalModelRequestFields)
	}
	if got := outputConfig["effort"]; got != "high" {
		t.Fatalf("expected xhigh to clamp to supported high, got %#v", got)
	}
}

func TestApplyReasoningEffortSkipsUnsupportedModelSchema(t *testing.T) {
	h := &Handler{cachedModels: []ModelInfo{{ModelId: "claude-sonnet-4.5"}}}
	payload := &KiroPayload{}
	h.applyReasoningEffort(payload, "claude-sonnet-4.5", "high")
	if payload.AdditionalModelRequestFields != nil {
		t.Fatalf("expected unsupported model to skip native effort forwarding, got %#v", payload.AdditionalModelRequestFields)
	}
}

func effortSchemaModel(id string, levels ...interface{}) ModelInfo {
	return ModelInfo{
		ModelId: id,
		AdditionalModelRequestFieldsSchema: map[string]interface{}{
			"properties": map[string]interface{}{
				"output_config": map[string]interface{}{
					"properties": map[string]interface{}{
						"effort": map[string]interface{}{"enum": levels},
					},
				},
			},
		},
	}
}

// captureAdditionalFields records the additionalModelRequestFields of every upstream call.
func captureAdditionalFields(t *testing.T, calls chan<- map[string]interface{}) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var payload KiroPayload
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			t.Errorf("decode payload: %v", err)
		}
		calls <- payload.AdditionalModelRequestFields
		writeKiroTextResponse(t, w, "ok")
	}
}

func TestClaudeMessagesForwardsOutputConfigEffort(t *testing.T) {
	seedNativeModels(t, "claude-opus-4.8")
	cases := []struct {
		name, body, want string
	}{
		{
			name: "adaptive thinking",
			body: `{"model":"claude-opus-4.8","max_tokens":64,"thinking":{"type":"adaptive"},"output_config":{"effort":"high"},
				"messages":[{"role":"user","content":"hi"}]}`,
			want: "high",
		},
		{
			name: "effort without thinking, streaming",
			body: `{"model":"claude-opus-4.8","max_tokens":64,"stream":true,"output_config":{"effort":"low"},
				"messages":[{"role":"user","content":"hi"}]}`,
			want: "low",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			calls := make(chan map[string]interface{}, 1)
			h := newStreamTestHandler(t, captureAdditionalFields(t, calls))
			h.cachedModels = []ModelInfo{effortSchemaModel("claude-opus-4.8", "low", "medium", "high")}

			if rec := postClaudeMessages(t, h, tc.body); rec.Code != http.StatusOK {
				t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
			}
			fields := <-calls
			outputConfig, _ := fields["output_config"].(map[string]interface{})
			if outputConfig["effort"] != tc.want {
				t.Fatalf("additionalModelRequestFields = %#v, want output_config.effort=%q", fields, tc.want)
			}
		})
	}
}

func TestClaudeWebSearchLoopForwardsOutputConfigEffort(t *testing.T) {
	seedNativeModels(t, "claude-opus-4.8")
	calls := make(chan map[string]interface{}, 1)
	h := newStreamTestHandler(t, captureAdditionalFields(t, calls))
	h.cachedModels = []ModelInfo{effortSchemaModel("claude-opus-4.8", "low", "medium", "high")}

	decodeClaudeMessage(t, postClaudeMessages(t, h, `{"model":"claude-opus-4.8","max_tokens":64,"output_config":{"effort":"medium"},
		"tools":[{"type":"web_search_20250305","name":"web_search"}],
		"messages":[{"role":"user","content":"What is the latest Go?"}]}`))

	fields := <-calls
	outputConfig, _ := fields["output_config"].(map[string]interface{})
	if outputConfig["effort"] != "medium" {
		t.Fatalf("additionalModelRequestFields = %#v, want output_config.effort=medium", fields)
	}
}

func TestApplyReasoningEffortSendsSchemaSpelling(t *testing.T) {
	for _, tc := range []struct {
		levels []interface{}
		effort string
		want   string
	}{
		{[]interface{}{"low", "medium", "high", "max"}, "max", "max"},
		{[]interface{}{"low", "medium", "high", "max"}, "xhigh", "max"},
		{[]interface{}{"low", "medium", "high", "xhigh"}, "max", "xhigh"},
		{[]interface{}{"low", "medium", "high", "max"}, "medium", "medium"},
		{[]interface{}{"low", "medium", "high", "xhigh", "max"}, "max", "max"},
		{[]interface{}{"low", "medium", "high", "xhigh", "max"}, "xhigh", "xhigh"},
		{[]interface{}{"max", "xhigh", "high", "medium", "low"}, "xhigh", "xhigh"},
		{[]interface{}{"low", "medium", "high"}, "max", "high"},
	} {
		h := &Handler{cachedModels: []ModelInfo{effortSchemaModel("claude-opus-4.8", tc.levels...)}}
		payload := &KiroPayload{}
		h.applyReasoningEffort(payload, "claude-opus-4.8", tc.effort)
		outputConfig, _ := payload.AdditionalModelRequestFields["output_config"].(map[string]interface{})
		if got := outputConfig["effort"]; got != tc.want {
			t.Fatalf("levels %v effort %q: got %#v, want %q", tc.levels, tc.effort, got, tc.want)
		}
	}
}

// GPT, Grok and Kimi list their effort as reasoning.effort, live; the proxy only read
// output_config.effort, so a client's effort never reached them.
func TestApplyReasoningEffortUsesTheReasoningField(t *testing.T) {
	h := &Handler{cachedModels: []ModelInfo{{
		ModelId: "kimi-k3",
		AdditionalModelRequestFieldsSchema: map[string]interface{}{
			"properties": map[string]interface{}{
				"reasoning": map[string]interface{}{
					"properties": map[string]interface{}{
						"effort": map[string]interface{}{"enum": []interface{}{"low", "high", "max"}},
					},
				},
			},
		},
	}}}
	for effort, want := range map[string]string{"low": "low", "medium": "low", "high": "high", "xhigh": "max", "max": "max"} {
		payload := &KiroPayload{}
		h.applyReasoningEffort(payload, "kimi-k3", effort)
		reasoning, _ := payload.AdditionalModelRequestFields["reasoning"].(map[string]interface{})
		if reasoning["effort"] != want || len(payload.AdditionalModelRequestFields) != 1 {
			t.Fatalf("effort %s: additionalModelRequestFields = %#v, want reasoning.effort=%s", effort, payload.AdditionalModelRequestFields, want)
		}
	}
}

// Kiro lists the model's own id; the client may name a -thinking variant or an alias of it.
func TestApplyReasoningEffortLooksUpTheKiroModel(t *testing.T) {
	seedNativeModels(t, "claude-opus-4.8")
	h := &Handler{cachedModels: []ModelInfo{effortSchemaModel("claude-opus-4.8", "low", "medium", "high")}}
	payload := ClaudeToKiro(&ClaudeRequest{Model: "claude-opus-4.8-thinking", MaxTokens: 64, Messages: []ClaudeMessage{{Role: "user", Content: "hi"}}}, true)
	h.applyReasoningEffort(payload, "claude-opus-4.8-thinking", "medium")
	outputConfig, _ := payload.AdditionalModelRequestFields["output_config"].(map[string]interface{})
	if outputConfig["effort"] != "medium" {
		t.Fatalf("additionalModelRequestFields = %#v, want output_config.effort=medium", payload.AdditionalModelRequestFields)
	}
}

// A client that says none got the same as one that says nothing: a -thinking model still
// thought, and a model with its own none level fell back to its default level.
func TestReasoningEffortNoneTurnsThinkingOff(t *testing.T) {
	for _, effort := range []string{"none", "off", "disabled", " NONE "} {
		if resolveThinkingWithEffort(true, effort) || resolveThinkingWithEffort(false, effort) {
			t.Errorf("effort %q left thinking on", effort)
		}
	}
	for _, effort := range []string{"", "unheard-of"} {
		if !resolveThinkingWithEffort(true, effort) || resolveThinkingWithEffort(false, effort) {
			t.Errorf("effort %q changed the model's own thinking", effort)
		}
	}

	for _, tc := range []struct {
		levels []interface{}
		effort string
		want   interface{}
	}{
		{[]interface{}{"none", "low", "high"}, "none", "none"},
		{[]interface{}{"None", "low", "high"}, "off", "None"},
		{[]interface{}{"low", "high"}, "none", nil},
		{[]interface{}{"none", "low", "high"}, "", nil},
		{[]interface{}{"none", "low", "high"}, "minimal", nil},
		{[]interface{}{"none", "medium", "high"}, "low", "medium"},
	} {
		h := &Handler{cachedModels: []ModelInfo{effortSchemaModel("gpt-5.5", tc.levels...)}}
		payload := &KiroPayload{}
		h.applyReasoningEffort(payload, "gpt-5.5", tc.effort)
		setting, _ := payload.AdditionalModelRequestFields["output_config"].(map[string]interface{})
		if setting["effort"] != tc.want {
			t.Errorf("levels %v effort %q: sent %#v, want %#v", tc.levels, tc.effort, payload.AdditionalModelRequestFields, tc.want)
		}
	}
}
