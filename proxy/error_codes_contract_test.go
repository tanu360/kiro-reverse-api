package proxy

import (
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"testing"
)

// The error-code contract between the server and the admin UI: every code a Go
// package can put in an answer or a status the UI reads must be handled by the
// UI (SERVER_ERROR_CODES in ui/src/lib/api/server-errors.ts or a feature's own
// map or switch), and every translation key the UI gives a code must exist in
// every locale. Both sides are read as source, so a code added on one side only
// fails here.

// codePackages are the Go packages whose codes reach the admin or user UI.
var codePackages = []string{"auth", "config", "proxy", "proxypool", "tunnel", "updater"}

// clientCodePrefix names the constants and functions that hold the codes of the
// OpenAI-format errors API clients get (openAIErrorCode, openAIContextOverflowCode),
// which the UI never shows.
const clientCodePrefix = "openAI"

var (
	errorCodeValue = regexp.MustCompile(`^[a-z][a-z0-9]*(_[a-z0-9]+)*$`)
	// A constant that holds a code: codeX / CodeX, xCode, BackupCodeX, and the
	// updater's FailX, proxypool's KindX and the alert deliveries' alertErrX.
	errorCodeName = regexp.MustCompile(`^(code|Code)[A-Z]|Code([A-Z]|$)|^(Fail|Kind|alertErr)[A-Z]`)
	// Calls that take a code, and the argument it is.
	errorCodeArgs = map[string]int{
		"writeAdminError":       2,
		"writeAdminErrorDetail": 2,
		"writeAdminErr":         3,
		"writeGuessLimited":     2,
		"adminErrorBody":        1,
		"newAdminErrorRow":      1,
		"failOr":                1,
		"flowError":             0,
		"flowErrorDetail":       0,
		"wrapFlowError":         0,
		"invalidModelMapping":   1,
		"invalidResponseHeader": 1,
	}
	// Struct fields and JSON keys that hold a code.
	errorCodeKeys = map[string]bool{"Code": true, "code": true, "ErrorCode": true, "errorCode": true}
)

func repoRoot(t *testing.T) string {
	t.Helper()
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("no caller information")
	}
	return filepath.Dir(filepath.Dir(file))
}

// goErrorCodes returns each code the Go packages write, with where it is written.
func goErrorCodes(t *testing.T, root string) map[string]string {
	t.Helper()
	codes := make(map[string]string)
	fset := token.NewFileSet()
	add := func(lit ast.Expr) {
		basic, ok := lit.(*ast.BasicLit)
		if !ok || basic.Kind != token.STRING {
			return
		}
		value, err := strconv.Unquote(basic.Value)
		if err != nil || !errorCodeValue.MatchString(value) {
			return
		}
		if _, seen := codes[value]; !seen {
			pos := fset.Position(basic.Pos())
			rel, _ := filepath.Rel(root, pos.Filename)
			codes[value] = rel + ":" + strconv.Itoa(pos.Line)
		}
	}
	for _, pkg := range codePackages {
		files, err := filepath.Glob(filepath.Join(root, pkg, "*.go"))
		if err != nil {
			t.Fatal(err)
		}
		for _, path := range files {
			if strings.HasSuffix(path, "_test.go") {
				continue
			}
			file, err := parser.ParseFile(fset, path, nil, 0)
			if err != nil {
				t.Fatalf("parse %s: %v", path, err)
			}
			ast.Inspect(file, func(node ast.Node) bool {
				switch n := node.(type) {
				case *ast.ValueSpec:
					for i, name := range n.Names {
						if i < len(n.Values) && errorCodeName.MatchString(name.Name) && !strings.HasPrefix(name.Name, clientCodePrefix) {
							add(n.Values[i])
						}
					}
				case *ast.KeyValueExpr:
					key := ""
					switch k := n.Key.(type) {
					case *ast.Ident:
						key = k.Name
					case *ast.BasicLit:
						key, _ = strconv.Unquote(k.Value)
					}
					if errorCodeKeys[key] {
						add(n.Value)
					}
				case *ast.CallExpr:
					name := ""
					switch fn := n.Fun.(type) {
					case *ast.Ident:
						name = fn.Name
					case *ast.SelectorExpr:
						name = fn.Sel.Name
					}
					if index, ok := errorCodeArgs[name]; ok && index < len(n.Args) {
						add(n.Args[index])
					}
				case *ast.FuncDecl:
					// A function that picks a code, such as responseHeaderNameCode.
					if strings.HasSuffix(n.Name.Name, "Code") && !strings.HasPrefix(n.Name.Name, clientCodePrefix) && n.Body != nil {
						ast.Inspect(n.Body, func(inner ast.Node) bool {
							if ret, ok := inner.(*ast.ReturnStmt); ok {
								for _, result := range ret.Results {
									add(result)
								}
							}
							return true
						})
					}
				}
				return true
			})
		}
	}
	return codes
}

// uiCodeUse is one place the UI handles a code, and the translation key it uses (if any).
type uiCodeUse struct {
	file string
	key  string
	ns   string
}

var (
	uiMapEntry   = regexp.MustCompile(`(?m)^\s*"?([a-z][a-z0-9_]*)"?\s*:\s*(?:"([^"\n]*)"|([A-Z][A-Z0-9_]*))\s*,?\s*$`)
	uiCase       = regexp.MustCompile(`case\s+"([a-z][a-z0-9_]*)"\s*:`)
	uiEquals     = regexp.MustCompile(`===\s*"([a-z][a-z0-9_]*)"`)
	uiTCall      = regexp.MustCompile(`\bt\(\s*"([^"]+)"`)
	uiConst      = regexp.MustCompile(`(?m)^(?:export\s+)?const\s+([A-Z][A-Z0-9_]*)\s*=\s*"([^"\n]*)"`)
	uiUseT       = regexp.MustCompile(`useT\(\s*"([\w-]+)"\s*\)`)
	uiTransKey   = regexp.MustCompile(`^([a-z][\w-]*):([\w.-]+)$`)
	uiServerMaps = regexp.MustCompile(`(?s)export const SERVER_ERROR_CODES[^=]*=\s*\{(.*?)\n\};`)
)

// uiSourceFiles lists the shipped UI sources: no tests, test helpers or mocks.
func uiSourceFiles(t *testing.T, root string) []string {
	t.Helper()
	var files []string
	src := filepath.Join(root, "ui", "src")
	err := filepath.WalkDir(src, func(path string, entry os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(src, path)
		rel = filepath.ToSlash(rel)
		if entry.IsDir() {
			if rel == "test" || rel == "lib/mocks" {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, ".ts") && !strings.HasSuffix(path, ".tsx") {
			return nil
		}
		base := filepath.Base(path)
		if strings.Contains(base, ".test.") || base == "mocks.ts" || base == "routeTree.gen.ts" {
			return nil
		}
		files = append(files, path)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return files
}

// uiCodeUses returns, for each code-shaped name the UI handles, where and with which key.
func uiCodeUses(t *testing.T, root string) map[string][]uiCodeUse {
	t.Helper()
	uses := make(map[string][]uiCodeUse)
	for _, path := range uiSourceFiles(t, root) {
		data, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		src := string(data)
		rel, _ := filepath.Rel(root, path)
		consts := make(map[string]string)
		for _, m := range uiConst.FindAllStringSubmatch(src, -1) {
			consts[m[1]] = m[2]
		}
		ns := ""
		if m := uiUseT.FindStringSubmatch(src); m != nil {
			ns = m[1]
		}
		for _, m := range uiMapEntry.FindAllStringSubmatch(src, -1) {
			value := m[2]
			if m[3] != "" {
				value = consts[m[3]]
			}
			uses[m[1]] = append(uses[m[1]], uiCodeUse{file: rel, key: value, ns: ns})
		}
		// A switch case or comparison: the first t("…") after it is the code's text.
		for _, re := range []*regexp.Regexp{uiCase, uiEquals} {
			for _, loc := range re.FindAllStringSubmatchIndex(src, -1) {
				code := src[loc[2]:loc[3]]
				after := src[loc[1]:min(len(src), loc[1]+300)]
				if next := uiCase.FindStringIndex(after); next != nil {
					after = after[:next[0]]
				}
				key := ""
				if call := uiTCall.FindStringSubmatch(after); call != nil {
					key = call[1]
				}
				uses[code] = append(uses[code], uiCodeUse{file: rel, key: key, ns: ns})
			}
		}
	}
	return uses
}

// serverErrorCodeKeys is SERVER_ERROR_CODES itself: code -> translation key.
func serverErrorCodeKeys(t *testing.T, root string) map[string]string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(root, "ui", "src", "lib", "api", "server-errors.ts"))
	if err != nil {
		t.Fatal(err)
	}
	src := string(data)
	block := uiServerMaps.FindStringSubmatch(src)
	if block == nil {
		t.Fatal("server-errors.ts has no SERVER_ERROR_CODES object")
	}
	consts := make(map[string]string)
	for _, m := range uiConst.FindAllStringSubmatch(src, -1) {
		consts[m[1]] = m[2]
	}
	keys := make(map[string]string)
	for _, m := range uiMapEntry.FindAllStringSubmatch(block[1], -1) {
		value := m[2]
		if m[3] != "" {
			value = consts[m[3]]
		}
		keys[m[1]] = value
	}
	return keys
}

// localeKeys reads every locale file: namespace -> language -> keys.
func localeKeys(t *testing.T, root string) (map[string]map[string]map[string]bool, []string) {
	t.Helper()
	src := filepath.Join(root, "ui", "src")
	catalog := make(map[string]map[string]map[string]bool)
	langs := make(map[string]bool)
	load := func(pattern string, namespace func(path string) string) {
		paths, err := filepath.Glob(filepath.Join(src, pattern))
		if err != nil {
			t.Fatal(err)
		}
		for _, path := range paths {
			data, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			var dict map[string]string
			if err := json.Unmarshal(data, &dict); err != nil {
				t.Fatalf("%s: %v", path, err)
			}
			lang := strings.TrimSuffix(filepath.Base(path), ".json")
			ns := namespace(path)
			langs[lang] = true
			if catalog[ns] == nil {
				catalog[ns] = make(map[string]map[string]bool)
			}
			keys := make(map[string]bool, len(dict))
			for key := range dict {
				keys[key] = true
			}
			catalog[ns][lang] = keys
		}
	}
	load("locales/*.json", func(string) string { return "common" })
	load("locales/*/*.json", func(path string) string { return filepath.Base(filepath.Dir(path)) })
	load("features/*/locales/*.json", func(path string) string { return filepath.Base(filepath.Dir(filepath.Dir(path))) })
	list := make([]string, 0, len(langs))
	for lang := range langs {
		list = append(list, lang)
	}
	sort.Strings(list)
	return catalog, list
}

var pluralSuffix = regexp.MustCompile(`_(zero|one|two|few|many|other)$`)

// missingLocales names the languages without key in ns ("" for: in any namespace).
func missingLocales(catalog map[string]map[string]map[string]bool, langs []string, ns, key string) []string {
	has := func(keys map[string]bool) bool {
		if keys[key] {
			return true
		}
		for name := range keys {
			if pluralSuffix.ReplaceAllString(name, "") == key {
				return true
			}
		}
		return false
	}
	missingIn := func(ns string) []string {
		var missing []string
		for _, lang := range langs {
			if !has(catalog[ns][lang]) {
				missing = append(missing, lang)
			}
		}
		return missing
	}
	if ns != "" {
		return missingIn(ns)
	}
	best := langs
	for name := range catalog {
		if missing := missingIn(name); len(missing) < len(best) {
			best = missing
		}
	}
	return best
}

func TestErrorCodesReachTheUI(t *testing.T) {
	root := repoRoot(t)
	goCodes := goErrorCodes(t, root)
	uses := uiCodeUses(t, root)
	serverKeys := serverErrorCodeKeys(t, root)
	catalog, langs := localeKeys(t, root)
	if len(goCodes) < 100 || len(serverKeys) < 100 || len(langs) < 5 {
		t.Fatalf("read %d Go codes, %d SERVER_ERROR_CODES entries, %d languages: the scan is broken", len(goCodes), len(serverKeys), len(langs))
	}

	codes := make([]string, 0, len(goCodes))
	for code := range goCodes {
		codes = append(codes, code)
	}
	sort.Strings(codes)
	for _, code := range codes {
		if len(uses[code]) == 0 {
			t.Errorf("%s writes code %q, which the UI does not handle: add it to SERVER_ERROR_CODES in ui/src/lib/api/server-errors.ts (or the feature's own map) with a translation in every locale", goCodes[code], code)
		}
	}

	// Every translation key the UI gives a Go code, and all of SERVER_ERROR_CODES, in every locale.
	checked := make(map[uiCodeUse]bool)
	check := func(where, code string, use uiCodeUse) {
		if checked[use] {
			return
		}
		checked[use] = true
		key, ns := use.key, use.ns
		if m := uiTransKey.FindStringSubmatch(key); m != nil {
			ns, key = m[1], m[2]
		} else if key == "" || strings.ContainsAny(key, " :/") {
			return
		} else if !strings.Contains(key, ".") {
			// A plain value (a form field such as "cadence"), not a translation key.
			return
		}
		if missing := missingLocales(catalog, langs, ns, key); len(missing) > 0 {
			t.Errorf("%s: code %q uses %s:%s, missing in %v", where, code, ns, key, missing)
		}
	}
	for _, code := range codes {
		for _, use := range uses[code] {
			check(use.file, code, use)
		}
	}
	for code, key := range serverKeys {
		if uiTransKey.FindStringSubmatch(key) == nil {
			t.Errorf("SERVER_ERROR_CODES[%q] = %q is not a namespaced translation key", code, key)
			continue
		}
		check("ui/src/lib/api/server-errors.ts", code, uiCodeUse{file: "ui/src/lib/api/server-errors.ts", key: key})
	}
}
