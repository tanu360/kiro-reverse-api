package proxy

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"unicode/utf8"
)

// sentToolNames posts a Messages request and returns the tool names and the text Kiro got.
func sentToolNames(t *testing.T, tools, messages, extra string) (status int, names []string, text, reply string) {
	t.Helper()
	h := newStreamTestHandler(t, func(w http.ResponseWriter, r *http.Request) {
		var payload KiroPayload
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			t.Error(err)
		}
		text = sentText(t, &payload)
		if c := payload.ConversationState.CurrentMessage.UserInputMessage.UserInputMessageContext; c != nil {
			for _, tool := range c.Tools {
				names = append(names, tool.ToolSpecification.Name)
			}
		}
		writeKiroTextResponse(t, w, "ok")
	})
	rec := httptest.NewRecorder()
	body := `{"model":"claude-sonnet-4.5","max_tokens":50,"tools":` + tools + `,"messages":` + messages + extra + `}`
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/v1/messages", strings.NewReader(body)))
	return rec.Code, names, text, rec.Body.String()
}

const bashToolJSON = `{"name":"Bash","description":"run","input_schema":{"type":"object"}}`

func TestServerToolsTheProxyCannotRunAreNotOffered(t *testing.T) {
	tools := `[{"type":"advisor_20260301","name":"advisor","model":"claude-opus-5-5"},
		{"type":"web_fetch_20250910","name":"web_fetch"},{"type":"code_execution_20250825","name":"code_execution"},
		{"type":"tool_search_tool_regex_20251119","name":"tool_search_tool_regex"},
		{"type":"mcp_toolset","mcp_server_name":"docs"},
		{"type":"memory_20250818","name":"memory"},{"name":"advisor","description":"the client's own","input_schema":{"type":"object"}},` + bashToolJSON + `]`
	status, names, _, reply := sentToolNames(t, tools, `[{"role":"user","content":"hi"}]`, "")
	//! memory runs in the client, and a client tool may share a server tool's name.
	if want := []string{"memory", "advisor", "bash"}; status != http.StatusOK || !slices.Equal(names, want) {
		t.Fatalf("status %d, tools %v, want %v: %s", status, names, want, reply)
	}
}

func TestToolChoiceOfAServerToolTheProxyCannotRunIsRefused(t *testing.T) {
	status, names, _, reply := sentToolNames(t, `[{"type":"web_fetch_20250910","name":"web_fetch"},`+bashToolJSON+`]`,
		`[{"role":"user","content":"hi"}]`, `,"tool_choice":{"type":"tool","name":"web_fetch"}`)
	if status != http.StatusBadRequest || names != nil || !strings.Contains(reply, `\"web_fetch\"`) {
		t.Fatalf("status %d, tools %v: %s", status, names, reply)
	}
}

func TestMidConversationToolChanges(t *testing.T) {
	const query = `{"type":"tool_addition","tool":{"type":"tool_definition","definition":{"name":"query","description":"Run SQL","input_schema":{"type":"object","properties":{"sql":{"type":"string"}}}}}}`
	change := func(kind, name string) string {
		return `{"type":"` + kind + `","tool":{"type":"tool_reference","name":"` + name + `"}}`
	}
	for _, tc := range []struct {
		name, blocks string
		want         []string
	}{
		{"reference to a declared tool", change("tool_addition", "Bash"), []string{"bash"}},
		{"reference to the advisor", change("tool_addition", "advisor"), []string{"bash"}},
		{"new definition", query, []string{"bash", "query"}},
		{"definition sent again", query + "," + query, []string{"bash", "query"}},
		{"removal", change("tool_removal", "Bash"), nil},
		{"removal, then back", change("tool_removal", "Bash") + "," + change("tool_addition", "Bash"), []string{"bash"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			status, names, text, reply := sentToolNames(t, `[{"type":"advisor_20260301","name":"advisor"},`+bashToolJSON+`]`,
				`[{"role":"user","content":"hi"},{"role":"system","content":[{"type":"text","text":"keep this"},`+tc.blocks+`]}]`, "")
			if status != http.StatusOK || !slices.Equal(names, tc.want) {
				t.Fatalf("status %d, tools %v, want %v: %s", status, names, tc.want, reply)
			}
			if !strings.Contains(text, "keep this") || strings.Contains(text, "omitted") {
				t.Fatalf("Kiro got %q", text)
			}
		})
	}
}

func TestLongToolDescriptionKeepsWholeCharacters(t *testing.T) {
	description := strings.Repeat("a", maxToolDescLen-1) + "中文"
	claude, _ := convertClaudeTools([]ClaudeTool{{Name: "x", Description: description}})
	var tool OpenAITool
	tool.Type, tool.Function.Name, tool.Function.Description = "function", "x", description
	openAI, _ := convertOpenAITools([]OpenAITool{tool})
	for api, got := range map[string]string{"claude": claude[0].ToolSpecification.Description, "openai": openAI[0].ToolSpecification.Description} {
		if want := strings.Repeat("a", maxToolDescLen-1) + "..."; !utf8.ValidString(got) || got != want {
			t.Errorf("%s: description ends in %q", api, got[len(got)-8:])
		}
	}
}
