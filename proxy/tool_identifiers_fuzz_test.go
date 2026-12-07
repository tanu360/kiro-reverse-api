package proxy

import (
	"strings"
	"testing"
	"unicode/utf8"
)

func FuzzKiroToolUseID(f *testing.F) {
	for _, seed := range [][2]string{
		{"", "toolu_01"},
		{"toolu_01ABC", "call_abc-123"},
		{"functions.read:0", "functions.read:1"},
		{"id with space", "id/with/slash"},
		{strings.Repeat("a", 64), strings.Repeat("a", 65)},
		{"ünïcode", "\xff\xfe"},
	} {
		f.Add(seed[0], seed[1])
	}
	f.Fuzz(func(t *testing.T, a, b string) {
		gotA, gotB := kiroToolUseID(a), kiroToolUseID(b)
		for _, c := range [][2]string{{a, gotA}, {b, gotB}} {
			in, out := c[0], c[1]
			if in == "" {
				if out != "" {
					t.Fatalf("empty ID became %q", out)
				}
				continue
			}
			if len(out) == 0 || !kiroAcceptsToolUseID(out) {
				t.Fatalf("ID %q became %q, which Kiro rejects", in, out)
			}
			if kiroAcceptsToolUseID(in) && out != in {
				t.Fatalf("accepted ID %q was rewritten to %q", in, out)
			}
			if again := kiroToolUseID(in); again != out {
				t.Fatalf("ID %q mapped to %q then %q", in, out, again)
			}
			if kiroToolUseID(out) != out {
				t.Fatalf("mapped ID %q is not stable", out)
			}
		}
		if a != b && gotA == gotB {
			t.Fatalf("distinct IDs %q and %q both became %q", a, b, gotA)
		}
	})
}

// fuzzToolNames turns one fuzz string into a tool list: one name per line. A first line of only
// "@" is a hosted web search tool (Chat Completions); a line of only "!" is a native Anthropic
// web search tool.
func fuzzToolNames(spec string) []string {
	lines := strings.Split(spec, "\n")
	if len(lines) > 24 {
		lines = lines[:24]
	}
	return lines
}

func checkKiroToolNames(t *testing.T, kiroNames, clientNames []string, nameMap map[string]string) {
	t.Helper()
	if len(kiroNames) != len(clientNames) {
		t.Fatalf("got %d Kiro tools for %d client tools %q: %q", len(kiroNames), len(clientNames), clientNames, kiroNames)
	}
	seen := map[string]bool{}
	for i, name := range kiroNames {
		if name == "" || len(name) > 64 {
			t.Fatalf("client tool %q became Kiro name %q (length %d)", clientNames[i], name, len(name))
		}
		if utf8.ValidString(clientNames[i]) && !utf8.ValidString(name) {
			t.Fatalf("client tool %q became invalid UTF-8 %q, which JSON turns into another name", clientNames[i], name)
		}
		if seen[name] {
			t.Fatalf("Kiro name %q declared twice for %q", name, clientNames)
		}
		seen[name] = true
		back := name
		if mapped, ok := nameMap[name]; ok {
			back = mapped
		}
		if back != clientNames[i] {
			t.Fatalf("Kiro name %q maps back to %q, want %q", name, back, clientNames[i])
		}
	}
}

func FuzzConvertToolNames(f *testing.F) {
	for _, seed := range []string{
		"get_weather\nget-weather\ngetWeather",
		"",
		"_\n-\n__\ntool\ntool2",
		"mcp__server__" + strings.Repeat("x", 60) + "\nmcp__other__" + strings.Repeat("x", 60),
		strings.Repeat("a", 70) + "_first\n" + strings.Repeat("a", 70) + "_second",
		"@\nweb_search\nwebSearch",
		"web_search\n@\n@",
		"@\n@",
		"!\nweb_search",
		"get_évent\nget_Évent",
		strings.Repeat("é", 40),
		"functions.read\nfunctions/read\nfunctions read",
	} {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, spec string) {
		names := fuzzToolNames(spec)

		var claudeTools []ClaudeTool
		var claudeNames []string
		hasNativeSearch := false
		for _, name := range names {
			if name == "!" {
				claudeTools = append(claudeTools, ClaudeTool{Type: "web_search_20250305", Name: webSearchToolName})
				hasNativeSearch = true
				continue
			}
			claudeTools = append(claudeTools, ClaudeTool{Name: name, InputSchema: map[string]interface{}{"type": "object"}})
			claudeNames = append(claudeNames, name)
		}
		kiroTools, nameMap := convertClaudeTools(claudeTools)
		if !hasNativeSearch {
			kiroNames := make([]string, 0, len(kiroTools))
			for _, tool := range kiroTools {
				kiroNames = append(kiroNames, tool.ToolSpecification.Name)
			}
			checkKiroToolNames(t, kiroNames, claudeNames, nameMap)
		} else {
			checkDistinctKiroNames(t, kiroTools)
		}

		var openAITools []OpenAITool
		for _, name := range names {
			tool := OpenAITool{Type: "function"}
			if name == "@" {
				tool.Type = "web_search"
			}
			tool.Function.Name = name
			openAITools = append(openAITools, tool)
		}
		//! The hosted search is declared once, and not at all when a client function takes its Kiro name.
		declaredSearches := declaredOpenAIHostedSearches(openAITools)
		var openAINames []string
		for i, tool := range openAITools {
			switch {
			case tool.Type == "web_search":
				if declaredSearches[i] {
					openAINames = append(openAINames, webSearchToolName)
				}
			case strings.TrimSpace(tool.Function.Name) == "":
				//! Nameless functions are skipped by the translator.
			default:
				openAINames = append(openAINames, strings.TrimSpace(tool.Function.Name))
			}
		}
		kiroTools, nameMap = convertOpenAITools(openAITools)
		checkDistinctKiroNames(t, kiroTools)
		kiroNames := make([]string, 0, len(kiroTools))
		for _, tool := range kiroTools {
			kiroNames = append(kiroNames, tool.ToolSpecification.Name)
		}
		checkKiroToolNames(t, kiroNames, openAINames, nameMap)
	})
}

func checkDistinctKiroNames(t *testing.T, tools []KiroToolWrapper) {
	t.Helper()
	seen := map[string]bool{}
	for _, tool := range tools {
		name := tool.ToolSpecification.Name
		if name == "" || len(name) > 64 {
			t.Fatalf("Kiro tool name %q (length %d)", name, len(name))
		}
		if seen[name] {
			t.Fatalf("Kiro name %q declared twice", name)
		}
		seen[name] = true
	}
}
