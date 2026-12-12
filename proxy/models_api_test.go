package proxy

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"kiro-proxy/config"
)

func serveModels(h *Handler, method, path, key string, anthropic bool) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, nil)
	req.Header.Set("Authorization", "Bearer "+key)
	if anthropic {
		req.Header.Set("anthropic-version", "2023-06-01")
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestModelsListHasBothSDKShapes(t *testing.T) {
	h := modelTestHandler(t)
	key := addTestKey(t, config.ApiKeyEntry{Key: "sk-models-shape"})
	requireKeys(t)
	rec := serveModels(h, http.MethodGet, "/v1/models", key.Key, true)
	var body struct {
		Object  string                   `json:"object"`
		Data    []map[string]interface{} `json:"data"`
		HasMore *bool                    `json:"has_more"`
		FirstID string                   `json:"first_id"`
		LastID  string                   `json:"last_id"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || rec.Code != http.StatusOK {
		t.Fatalf("status %d body %s", rec.Code, rec.Body.String())
	}
	if body.Object != "list" || body.HasMore == nil || *body.HasMore || body.FirstID == "" || body.LastID == "" {
		t.Fatalf("list envelope = %+v", body)
	}
	for _, m := range body.Data {
		if m["type"] != "model" || m["display_name"] == "" || m["created_at"] != "2025-01-01T00:00:00Z" || m["created"] == nil || m["object"] != "model" {
			t.Fatalf("model entry missing a field: %v", m)
		}
	}
	if got := modelDisplayName("claude-haiku-4.5"); got != "Claude Haiku 4.5" {
		t.Fatalf("display name = %q", got)
	}

	rec = serveModels(h, http.MethodGet, "/v1/models?limit=2", key.Key, true)
	var page struct {
		Data    []map[string]interface{} `json:"data"`
		HasMore bool                     `json:"has_more"`
		LastID  string                   `json:"last_id"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &page); err != nil || len(page.Data) != 2 || !page.HasMore {
		t.Fatalf("limit=2: %s", rec.Body.String())
	}
	rec = serveModels(h, http.MethodGet, "/v1/models?limit=1000&after_id="+page.LastID, key.Key, true)
	var rest struct {
		Data []map[string]interface{} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &rest); err != nil || len(rest.Data) != len(body.Data)-2 {
		t.Fatalf("after_id page has %d of %d", len(rest.Data), len(body.Data)-2)
	}
	if rec := serveModels(h, http.MethodGet, "/v1/models?limit=0", key.Key, true); rec.Code != http.StatusBadRequest {
		t.Fatalf("limit=0: %d", rec.Code)
	}
}

// listedModelEntry is a /v1/models entry as the Anthropic SDK reads it, plus owned_by and the
// description Claude Code's model picker reads.
type listedModelEntry struct {
	ID             string  `json:"id"`
	OwnedBy        string  `json:"owned_by"`
	DisplayName    string  `json:"display_name"`
	Description    *string `json:"description"`
	MaxInputTokens int     `json:"max_input_tokens"`
	MaxTokens      int     `json:"max_tokens"`
	Lifecycle      string  `json:"lifecycle"`
	Line           *string `json:"line"`
	Capabilities   struct {
		ImageInput struct {
			Supported bool `json:"supported"`
		} `json:"image_input"`
		PDFInput struct {
			Supported bool `json:"supported"`
		} `json:"pdf_input"`
		Thinking struct {
			Supported bool `json:"supported"`
			Types     struct {
				Adaptive struct {
					Supported bool `json:"supported"`
				} `json:"adaptive"`
				Disabled struct {
					Supported bool `json:"supported"`
				} `json:"disabled"`
			} `json:"types"`
		} `json:"thinking"`
		Effort struct {
			Max struct {
				Supported bool `json:"supported"`
			} `json:"max"`
		} `json:"effort"`
		Batch struct {
			Supported bool `json:"supported"`
		} `json:"batch"`
	} `json:"capabilities"`
}

func TestModelsListDescribesEachModel(t *testing.T) {
	h := modelTestHandler(t)
	limits := func(in, out int) *struct {
		MaxInputTokens  int `json:"maxInputTokens"`
		MaxOutputTokens int `json:"maxOutputTokens"`
	} {
		return &struct {
			MaxInputTokens  int `json:"maxInputTokens"`
			MaxOutputTokens int `json:"maxOutputTokens"`
		}{in, out}
	}
	h.cachedModels = []ModelInfo{
		{ModelId: "auto", ModelName: "Auto", InputTypes: []string{"TEXT", "IMAGE"}},
		{ModelId: "claude-haiku-4.5", ModelName: "Claude Haiku 4.5", InputTypes: []string{"TEXT", "IMAGE"}, TokenLimits: limits(200000, 64000)},
		{ModelId: "deepseek-9.9", ModelName: "DeepSeek 9.9", Description: "Preview of DeepSeek 9.9", InputTypes: []string{"TEXT"}, TokenLimits: limits(164000, 32000)},
		{ModelId: "qwen9-coder", InputTypes: []string{"TEXT"}},
	}
	recordUpstreamContextWindows(h.cachedModels)
	recordUpstreamMaxOutputTokens(h.cachedModels)
	key := addTestKey(t, config.ApiKeyEntry{Key: "sk-models-describe"})
	requireKeys(t)

	rec := serveModels(h, http.MethodGet, "/v1/models", key.Key, true)
	var body struct {
		Data []listedModelEntry `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || rec.Code != http.StatusOK {
		t.Fatalf("status %d body %s", rec.Code, rec.Body.String())
	}
	//! Only fields of the OpenAI and Anthropic model objects, plus description, are listed.
	var raw struct {
		Data []map[string]interface{} `json:"data"`
	}
	json.Unmarshal(rec.Body.Bytes(), &raw)
	for _, m := range raw.Data {
		for _, field := range []string{"supports_image", "input_modalities", "modalities", "info"} {
			if _, ok := m[field]; ok {
				t.Errorf("%v lists %s", m["id"], field)
			}
		}
		caps, _ := m["capabilities"].(map[string]interface{})
		for _, field := range []string{"vision", "image", "image_vision"} {
			if _, ok := caps[field]; ok {
				t.Errorf("%v lists capabilities.%s", m["id"], field)
			}
		}
	}
	byID := map[string]listedModelEntry{}
	for _, m := range body.Data {
		byID[m.ID] = m
	}

	for id, want := range map[string]struct {
		owner, name, description string
		input, output            int
		image, think             bool
	}{
		"auto":                      {"kiro", "Auto", "", 0, 0, true, false},
		"claude-haiku-4.5":          {"anthropic", "Claude Haiku 4.5", "", 200000, 64000, true, false},
		"deepseek-9.9":              {"deepseek", "DeepSeek 9.9", "Preview of DeepSeek 9.9", 164000, 32000, false, false},
		"deepseek-9.9-thinking":     {"deepseek", "DeepSeek 9.9 Thinking", "Preview of DeepSeek 9.9", 164000, 32000, false, true},
		"qwen9-coder":               {"qwen", "qwen9-coder", "", 0, 0, false, false},
		"qwen9-coder-thinking":      {"qwen", "qwen9-coder-thinking", "", 0, 0, false, true},
		"claude-haiku-4.5-thinking": {"anthropic", "Claude Haiku 4.5 Thinking", "", 200000, 64000, true, true},
	} {
		m, ok := byID[id]
		if !ok {
			t.Fatalf("%s not listed: %s", id, rec.Body.String())
		}
		if m.OwnedBy != want.owner || m.DisplayName != want.name {
			t.Errorf("%s: owned_by %q display_name %q, want %q %q", id, m.OwnedBy, m.DisplayName, want.owner, want.name)
		}
		//! A model Kiro describes carries that description; one it does not has none.
		if (m.Description == nil) != (want.description == "") || (m.Description != nil && *m.Description != want.description) {
			t.Errorf("%s: description %v, want %q", id, m.Description, want.description)
		}
		//! The Anthropic SDK requires lifecycle; line is the Claude line or null.
		wantLine := map[string]string{"anthropic": "haiku"}[want.owner]
		if m.Lifecycle != "active" || (m.Line == nil) != (wantLine == "") || (m.Line != nil && *m.Line != wantLine) {
			t.Errorf("%s: lifecycle %q line %v, want active %q", id, m.Lifecycle, m.Line, wantLine)
		}
		//! A model Kiro gave no limits for still reports the ones the proxy works with.
		if (want.input > 0 && m.MaxInputTokens != want.input) || (want.output > 0 && m.MaxTokens != want.output) || m.MaxInputTokens <= 0 || m.MaxTokens <= 0 {
			t.Errorf("%s: max_input_tokens %d max_tokens %d, want %d %d", id, m.MaxInputTokens, m.MaxTokens, want.input, want.output)
		}
		c := m.Capabilities
		//! Kiro reads documents only on the models that take images; the others refuse or drop them.
		if c.ImageInput.Supported != want.image || c.PDFInput.Supported != want.image {
			t.Errorf("%s: image_input %v pdf_input %v, want %v", id, c.ImageInput.Supported, c.PDFInput.Supported, want.image)
		}
		//! A -thinking id always thinks, so it cannot take thinking type disabled.
		if !c.Thinking.Supported || !c.Thinking.Types.Adaptive.Supported || c.Thinking.Types.Disabled.Supported == want.think {
			t.Errorf("%s: thinking %+v", id, c.Thinking)
		}
		if !c.Effort.Max.Supported || c.Batch.Supported {
			t.Errorf("%s: effort max %v batch %v", id, c.Effort.Max.Supported, c.Batch.Supported)
		}
	}
}

func TestModelRetrieve(t *testing.T) {
	h := modelTestHandler(t)
	key := addTestKey(t, config.ApiKeyEntry{Key: "sk-models-get"})
	requireKeys(t)
	for _, anthropic := range []bool{false, true} {
		rec := serveModels(h, http.MethodGet, "/v1/models/claude-haiku-4.5", key.Key, anthropic)
		var m map[string]interface{}
		if err := json.Unmarshal(rec.Body.Bytes(), &m); err != nil || rec.Code != http.StatusOK || m["id"] != "claude-haiku-4.5" || m["type"] != "model" {
			t.Fatalf("retrieve: %d %s", rec.Code, rec.Body.String())
		}
	}
	rec := serveModels(h, http.MethodGet, "/v1/models/no-such-model", key.Key, false)
	if rec.Code != http.StatusNotFound || !strings.HasPrefix(rec.Header().Get("Content-Type"), "application/json") ||
		!strings.Contains(rec.Body.String(), `"code":"model_not_found"`) || rec.Header().Get(shouldRetryHeader) != "false" {
		t.Fatalf("unknown model: %d %s %v", rec.Code, rec.Body.String(), rec.Header())
	}
	rec = serveModels(h, http.MethodGet, "/v1/models/no-such-model", key.Key, true)
	if rec.Code != http.StatusNotFound || !strings.Contains(rec.Body.String(), `"type":"not_found_error"`) {
		t.Fatalf("unknown model, Anthropic shape: %d %s", rec.Code, rec.Body.String())
	}
	if rec := serveModels(h, http.MethodGet, "/v1/models/claude-haiku-4.5", "sk-wrong-key-0000", false); rec.Code != http.StatusUnauthorized {
		t.Fatalf("a wrong key must not read a model: %d", rec.Code)
	}
}

func TestUnknownClientPathIsJSON404(t *testing.T) {
	h := modelTestHandler(t)
	for _, anthropic := range []bool{false, true} {
		rec := serveModels(h, http.MethodPost, "/v1/embeddings", "", anthropic)
		if rec.Code != http.StatusNotFound || !strings.HasPrefix(rec.Header().Get("Content-Type"), "application/json") {
			t.Fatalf("anthropic=%t: %d %q %s", anthropic, rec.Code, rec.Header().Get("Content-Type"), rec.Body.String())
		}
		var body map[string]interface{}
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || body["error"] == nil {
			t.Fatalf("body %s", rec.Body.String())
		}
	}
}

func TestOpenAIErrorBodiesCarryCodeAndParam(t *testing.T) {
	rec := httptest.NewRecorder()
	(&Handler{}).sendOpenAIError(rec, http.StatusNotFound, "invalid_request_error", `model "x" is not available on any account`)
	var body struct {
		Error map[string]interface{} `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.Error["code"] != "model_not_found" || body.Error["param"] != "model" {
		t.Fatalf("error = %v", body.Error)
	}
	rec = httptest.NewRecorder()
	(&Handler{}).sendOpenAIError(rec, http.StatusBadRequest, "invalid_request_error", "messages must not be empty")
	if !strings.Contains(rec.Body.String(), `"code":null`) || !strings.Contains(rec.Body.String(), `"param":"messages"`) {
		t.Fatalf("a validation error names its field: %s", rec.Body.String())
	}
	rec = httptest.NewRecorder()
	(&Handler{}).sendOpenAIError(rec, http.StatusServiceUnavailable, "server_error", "No available accounts")
	if !strings.Contains(rec.Body.String(), `"code":null`) || !strings.Contains(rec.Body.String(), `"param":null`) {
		t.Fatalf("errors without a code carry null: %s", rec.Body.String())
	}
}
