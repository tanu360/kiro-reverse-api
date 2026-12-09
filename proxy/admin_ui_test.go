package proxy

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"fmt"
	"io"
	"kiro-proxy/config"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"testing/fstest"
)

const testIndexHTML = `<!doctype html><html><head><title>Kiro admin</title></head><body><div id="root"></div></body></html>`

func testAdminDist() fstest.MapFS {
	return fstest.MapFS{
		".keep":                   {Data: []byte{}},
		"index.html":              {Data: []byte(testIndexHTML)},
		"favicon.ico":             {Data: []byte("ICO-BYTES")},
		"icon-512.webp":           {Data: []byte("WEBP-BYTES")},
		"assets/index-abc123.js":  {Data: []byte("console.log('app')")},
		"assets/index-def456.css": {Data: []byte("body{}")},
	}
}

func serveAdminUI(h http.Handler, method, target string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(method, target, nil))
	return rec
}

// browserAccept is what a browser sends when it opens a page.
const browserAccept = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"

// servePage requests target the way a browser opening it does.
func servePage(h http.Handler, method, target string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(method, target, nil)
	req.Header.Set("Accept", browserAccept)
	h.ServeHTTP(rec, req)
	return rec
}

func assertIndexResponse(t *testing.T, rec *httptest.ResponseRecorder, target string) {
	t.Helper()
	if rec.Code != http.StatusOK {
		t.Fatalf("%s: status %d, want 200", target, rec.Code)
	}
	if got := rec.Body.String(); got != testIndexHTML {
		t.Fatalf("%s: body %q, want the index document", target, got)
	}
	if got := rec.Header().Get("Content-Type"); !strings.HasPrefix(got, "text/html") {
		t.Fatalf("%s: Content-Type %q, want text/html", target, got)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-cache" {
		t.Fatalf("%s: Cache-Control %q, want no-cache", target, got)
	}
}

// assertPlainNotFound checks the proxy's plain 404, the answer an API client always got.
func assertPlainNotFound(t *testing.T, rec *httptest.ResponseRecorder, target string) {
	t.Helper()
	if rec.Code != http.StatusNotFound {
		t.Fatalf("%s: status %d, want 404", target, rec.Code)
	}
	if got := strings.TrimSpace(rec.Body.String()); got != "Not Found" {
		t.Fatalf("%s: body %q, want the plain Not Found", target, got)
	}
}

// assertNotFoundPage checks what a browser gets for a path the server does not have: the app,
// whose router shows its not-found page, with a 404 status.
func assertNotFoundPage(t *testing.T, rec *httptest.ResponseRecorder, target string) {
	t.Helper()
	if rec.Code != http.StatusNotFound {
		t.Fatalf("%s: status %d, want 404", target, rec.Code)
	}
	if got := rec.Body.String(); got != testIndexHTML {
		t.Fatalf("%s: body %q, want the app", target, got)
	}
	if got := rec.Header().Get("Content-Type"); !strings.HasPrefix(got, "text/html") {
		t.Fatalf("%s: Content-Type %q, want text/html", target, got)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-cache" {
		t.Fatalf("%s: Cache-Control %q, want no-cache", target, got)
	}
}

// withAdminUI swaps the embedded admin UI for a fixture so tests that go through
// Handler.ServeHTTP do not depend on whether ui/dist was built locally.
func withAdminUI(t *testing.T, ui adminUI) {
	t.Helper()
	previous := defaultAdminUI
	defaultAdminUI = func() adminUI { return ui }
	t.Cleanup(func() { defaultAdminUI = previous })
}

func newRoutedHandlerForTest(t *testing.T) http.Handler {
	t.Helper()
	t.Setenv("ADMIN_PASSWORD", "")
	if err := config.Init(tempDBPath(t)); err != nil {
		t.Fatal(err)
	}
	withAdminUI(t, newAdminUIHandler(testAdminDist(), true))
	return newHandlerWithoutBackgroundForTest(t)
}

func TestAdminUIServesIndex(t *testing.T) {
	h := newAdminUIHandler(testAdminDist(), true)
	assertIndexResponse(t, servePage(h, http.MethodGet, "/"), "/")

	rec := servePage(h, http.MethodHead, "/")
	if rec.Code != http.StatusOK {
		t.Fatalf("HEAD /: status %d, want 200", rec.Code)
	}
	if rec.Body.Len() != 0 {
		t.Fatalf("HEAD /: wrote a %d-byte body", rec.Body.Len())
	}
}

func TestAdminUIDeepLinkFallback(t *testing.T) {
	h := newAdminUIHandler(testAdminDist(), true)
	for _, target := range []string{"/accounts", "/requests?page=2", "/accounts/abc/detail", "/api"} {
		assertIndexResponse(t, servePage(h, http.MethodGet, target), target)
		// Only a page load falls back to the app; an API client gets the plain 404.
		assertPlainNotFound(t, serveAdminUI(h, http.MethodGet, target), target+" (no Accept)")
	}
}

func TestAdminUIAssetCacheHeaders(t *testing.T) {
	h := newAdminUIHandler(testAdminDist(), true)

	rec := serveAdminUI(h, http.MethodGet, "/assets/index-abc123.js")
	if rec.Code != http.StatusOK {
		t.Fatalf("asset: status %d, want 200", rec.Code)
	}
	if got := rec.Body.String(); got != "console.log('app')" {
		t.Fatalf("asset: body %q", got)
	}
	if got := rec.Header().Get("Cache-Control"); got != "public, max-age=31536000, immutable" {
		t.Fatalf("asset: Cache-Control %q, want immutable", got)
	}
	if got := rec.Header().Get("Content-Type"); !strings.Contains(got, "javascript") {
		t.Fatalf("asset: Content-Type %q, want a JavaScript type", got)
	}

	// A script or stylesheet that is missing gets the plain 404, never the index; a browser
	// that opens one as a page gets the not-found page, never cached as immutable.
	for _, target := range []string{"/assets/missing.js", "/assets/", "/assets/nested/missing.css"} {
		assertPlainNotFound(t, serveAdminUI(h, http.MethodGet, target), target+" (no Accept)")
		assertNotFoundPage(t, servePage(h, http.MethodGet, target), target)
	}
}

func TestAdminUIRootFile(t *testing.T) {
	h := newAdminUIHandler(testAdminDist(), true)

	rec := serveAdminUI(h, http.MethodGet, "/favicon.ico")
	if rec.Code != http.StatusOK {
		t.Fatalf("favicon: status %d, want 200", rec.Code)
	}
	if got := rec.Body.String(); got != "ICO-BYTES" {
		t.Fatalf("favicon: body %q, want the file, not the index", got)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-cache" {
		t.Fatalf("favicon: Cache-Control %q, want no-cache", got)
	}

	// The index file itself is served in place, never redirected to the directory.
	assertIndexResponse(t, serveAdminUI(h, http.MethodGet, "/index.html"), "/index.html")
}

func TestAdminUIRejectsTraversal(t *testing.T) {
	h := newAdminUIHandler(testAdminDist(), true)
	for _, target := range []string{
		"/../go.mod",
		"/%2e%2e/x",
		"/%2e%2e/go.mod",
		"/assets/../../go.mod",
		"/./../handler.go",
	} {
		rec := servePage(h, http.MethodGet, target)
		body := rec.Body.String()
		switch rec.Code {
		case http.StatusOK:
			if body != testIndexHTML {
				t.Fatalf("%s: 200 with non-index body %q", target, body)
			}
		case http.StatusNotFound:
		default:
			t.Fatalf("%s: status %d, want index or 404", target, rec.Code)
		}
		if strings.Contains(body, "module kiro-proxy") || strings.Contains(body, "package proxy") {
			t.Fatalf("%s: served a file from outside the UI build", target)
		}
	}
}

func TestAdminUIOtherMethodsAreNotFound(t *testing.T) {
	h := newAdminUIHandler(testAdminDist(), true)
	for _, method := range []string{http.MethodPost, http.MethodPut, http.MethodDelete} {
		assertPlainNotFound(t, servePage(h, method, "/accounts"), method+" /accounts")
	}
}

func TestAdminUINotBuilt(t *testing.T) {
	h := newAdminUIHandler(fstest.MapFS{".keep": {Data: []byte{}}}, false)
	for _, target := range []string{"/", "/accounts", "/assets/index-abc123.js"} {
		rec := servePage(h, http.MethodGet, target)
		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("%s: status %d, want 503", target, rec.Code)
		}
		body := rec.Body.String()
		if !strings.Contains(body, "not built") {
			t.Fatalf("%s: body does not say the UI is not built: %q", target, body)
		}
		if !strings.Contains(body, "pnpm build") {
			t.Fatalf("%s: body does not explain how to build the UI", target)
		}
		if got := rec.Header().Get("Content-Type"); !strings.HasPrefix(got, "text/html") {
			t.Fatalf("%s: Content-Type %q, want text/html", target, got)
		}
		if got := rec.Header().Get("Cache-Control"); got != "no-store" {
			t.Fatalf("%s: Cache-Control %q, want no-store", target, got)
		}
	}
	assertPlainNotFound(t, serveAdminUI(h, http.MethodGet, "/accounts"), "/accounts (no Accept)")
}

func TestRootServesUIToBrowsersAndHealthToClients(t *testing.T) {
	h := newRoutedHandlerForTest(t)

	assertIndexResponse(t, servePage(h, http.MethodGet, "/"), "/ (browser)")

	for _, target := range []string{"/", "/health"} {
		rec := serveAdminUI(h, http.MethodGet, target)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: status %d, want 200", target, rec.Code)
		}
		var health map[string]any
		if err := json.NewDecoder(rec.Body).Decode(&health); err != nil {
			t.Fatalf("%s: body is not the health JSON: %v", target, err)
		}
		if health["status"] != "ok" {
			t.Fatalf("%s: health %v, want status ok", target, health)
		}
	}
	// /health stays JSON for a browser too.
	if rec := servePage(h, http.MethodGet, "/health"); strings.Contains(rec.Body.String(), testIndexHTML) {
		t.Fatal("/health served the admin UI to a browser")
	}
}

func TestRootRoutesKeepTheProxyAPI(t *testing.T) {
	h := newRoutedHandlerForTest(t)

	// The API page is a UI route; the admin API under it is not.
	assertIndexResponse(t, servePage(h, http.MethodGet, "/api"), "/api")
	rec := servePage(h, http.MethodGet, "/admin/api/status")
	if rec.Code != http.StatusUnauthorized || strings.Contains(rec.Body.String(), testIndexHTML) {
		t.Fatalf("/admin/api/status: status %d, want 401 from the admin API", rec.Code)
	}

	// Unknown proxy paths are a JSON 404 that SDKs can read, even for a browser; never the UI.
	rec = servePage(h, http.MethodGet, "/v1/unknown")
	if rec.Code != http.StatusNotFound || !strings.HasPrefix(rec.Header().Get("Content-Type"), "application/json") || strings.Contains(rec.Body.String(), testIndexHTML) {
		t.Fatalf("/v1/unknown: status %d %q %s, want a JSON 404", rec.Code, rec.Header().Get("Content-Type"), rec.Body.String())
	}
	assertPlainNotFound(t, serveAdminUI(h, http.MethodPost, "/unknown"), "POST /unknown")

	// Proxy routes are matched before the UI, for a browser too.
	for _, target := range []string{"/v1/models", "/models"} {
		rec = servePage(h, http.MethodGet, target)
		if got := rec.Header().Get("Content-Type"); !strings.HasPrefix(got, "application/json") {
			t.Fatalf("%s: Content-Type %q, want the proxy API's JSON", target, got)
		}
		if strings.Contains(rec.Body.String(), testIndexHTML) {
			t.Fatalf("%s: served the admin UI", target)
		}
	}
}

func TestPathsTheServerDoesNotHaveShowTheNotFoundPage(t *testing.T) {
	h := newRoutedHandlerForTest(t)

	// /metrics while it is off, a path no file can have, and a missing asset: a browser gets the
	// app's not-found page with a 404, a scraper or API client the plain 404.
	for _, target := range []string{"/metrics", "//accounts", "//", "/assets/missing.js"} {
		assertNotFoundPage(t, servePage(h, http.MethodGet, target), target)
		assertPlainNotFound(t, serveAdminUI(h, http.MethodGet, target), target+" (no Accept)")
		assertPlainNotFound(t, servePage(h, http.MethodPost, target), "POST "+target)
	}
	rec := servePage(h, http.MethodHead, "/metrics")
	if rec.Code != http.StatusNotFound || rec.Body.Len() != 0 {
		t.Fatalf("HEAD /metrics: status %d with a %d-byte body, want a bodyless 404", rec.Code, rec.Body.Len())
	}
}

func TestLegacyAdminPagesRedirectToRoot(t *testing.T) {
	h := newRoutedHandlerForTest(t)
	for target, want := range map[string]string{
		"/admin":                        "/",
		"/admin/":                       "/",
		"/admin/accounts":               "/accounts",
		"/admin/accounts?status=failed": "/accounts?status=failed",
		"/admin/api":                    "/api",
		"/admin/assets/index-abc123.js": "/assets/index-abc123.js",
		"/admin//evil.example/":         "/evil.example/",
		"/admin///evil.example?next=/x": "/evil.example?next=/x",
	} {
		rec := servePage(h, http.MethodGet, target)
		if rec.Code != http.StatusMovedPermanently {
			t.Fatalf("%s: status %d, want 301", target, rec.Code)
		}
		if got := rec.Header().Get("Location"); got != want {
			t.Fatalf("%s: Location %q, want %q", target, got, want)
		}
	}

	// A backslash after /admin/ must not turn into a protocol-relative redirect either.
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.URL.Path = "/admin/\\evil.example"
	h.ServeHTTP(rec, req)
	if got := rec.Header().Get("Location"); got != "/evil.example" {
		t.Fatalf("/admin/\\evil.example: Location %q, want /evil.example", got)
	}

	assertPlainNotFound(t, serveAdminUI(h, http.MethodPost, "/admin/accounts"), "POST /admin/accounts")
}

func TestAdminAPIUnaffected(t *testing.T) {
	t.Setenv("ADMIN_PASSWORD", "")
	if err := config.Init(tempDBPath(t)); err != nil {
		t.Fatal(err)
	}
	withAdminUI(t, newAdminUIHandler(testAdminDist(), true))
	h := newHandlerWithoutBackgroundForTest(t)

	rec := serveAdminUI(h, http.MethodGet, "/admin/api/status")
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("/admin/api/status: status %d, want 401", rec.Code)
	}
	var unauthorized map[string]string
	if err := json.NewDecoder(rec.Body).Decode(&unauthorized); err != nil {
		t.Fatalf("/admin/api/status: body is not JSON: %v", err)
	}
	if unauthorized["error"] != "Unauthorized" {
		t.Fatalf("/admin/api/status: body %v, want {\"error\":\"Unauthorized\"}", unauthorized)
	}

	rec = serveAdminUI(h, http.MethodGet, "/admin/api/first-run")
	if rec.Code != http.StatusOK {
		t.Fatalf("/admin/api/first-run: status %d, want 200", rec.Code)
	}
	if got := rec.Header().Get("Content-Type"); !strings.HasPrefix(got, "application/json") {
		t.Fatalf("/admin/api/first-run: Content-Type %q, want JSON", got)
	}
	var firstRun map[string]string
	if err := json.NewDecoder(rec.Body).Decode(&firstRun); err != nil {
		t.Fatalf("/admin/api/first-run: body is not JSON: %v", err)
	}
	if _, ok := firstRun["password"]; !ok {
		t.Fatalf("/admin/api/first-run: body %v has no password field", firstRun)
	}
}

func TestAcceptsGzipResponse(t *testing.T) {
	for _, tc := range []struct {
		name   string
		values []string // nil: no Accept-Encoding header at all
		want   bool
	}{
		{"missing header", nil, false},
		{"empty header", []string{""}, false},
		{"browser", []string{"gzip, deflate, br, zstd"}, true},
		{"gzip only", []string{"gzip"}, true},
		{"x-gzip alias", []string{"x-gzip"}, true},
		{"case-insensitive", []string{"GZip;Q=0.8"}, true},
		{"gzip refused", []string{"gzip;q=0"}, false},
		{"gzip refused with decimals", []string{"gzip;q=0.000, deflate"}, false},
		{"identity only", []string{"identity"}, false},
		{"other codings only", []string{"deflate, br"}, false},
		{"wildcard", []string{"*"}, true},
		{"wildcard refused", []string{"*;q=0"}, false},
		{"wildcard refused, identity named", []string{"*;q=0, identity"}, false},
		{"wildcard refused, gzip named", []string{"*;q=0, gzip"}, true},
		{"gzip named refused beats wildcard", []string{"gzip;q=0, *"}, false},
		{"identity ranked above gzip", []string{"gzip;q=0.5, identity"}, false},
		{"gzip ranked above identity", []string{"gzip, identity;q=0.5"}, true},
		{"tie prefers gzip", []string{"gzip;q=0.5, identity;q=0.5"}, true},
		{"low gzip, identity unranked", []string{"gzip;q=0.3"}, true},
		{"identity refused", []string{"identity;q=0, gzip"}, true},
		{"everything refused", []string{"identity;q=0, gzip;q=0"}, false},
		{"malformed q", []string{"gzip;q=abc"}, false},
		{"out-of-range q", []string{"gzip;q=2"}, false},
		{"NaN q", []string{"gzip;q=NaN"}, false},
		{"extra params", []string{"gzip; level=9 ; q=0.7"}, true},
		{"split across header lines", []string{"deflate", "gzip"}, true},
		{"blank entries", []string{" , ,gzip,"}, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			header := http.Header{}
			for _, v := range tc.values {
				header.Add("Accept-Encoding", v)
			}
			if got := acceptsGzipResponse(header); got != tc.want {
				t.Fatalf("Accept-Encoding %q: got %v, want %v", tc.values, got, tc.want)
			}
		})
	}
}

var (
	gzipTestIndexHTML = `<!doctype html><html><head><title>Kiro admin</title></head><body><div id="root"></div>` + strings.Repeat("<!-- padding -->", 100) + `</body></html>`
	gzipTestScript    = strings.Repeat("console.log('a compressible line of script');\n", 100)
	gzipTestStyle     = strings.Repeat("body{color:red}\n", 100)
	gzipTestPNG       = strings.Repeat("compressible but already a PNG ", 100)
)

// noiseBytes is n bytes gzip cannot shrink, standing in for a compressed font or image.
func noiseBytes(n int) []byte {
	b := make([]byte, n)
	state := uint32(2463534242)
	for i := range b {
		state ^= state << 13
		state ^= state >> 17
		state ^= state << 5
		b[i] = byte(state)
	}
	return b
}

func gzipTestDist() fstest.MapFS {
	return fstest.MapFS{
		"index.html":               {Data: []byte(gzipTestIndexHTML)},
		"manifest.json":            {Data: []byte(`{"name":"Kiro"}`)},
		"assets/app-abc123.js":     {Data: []byte(gzipTestScript)},
		"assets/app-abc123.css":    {Data: []byte(gzipTestStyle)},
		"assets/tiny-abc123.js":    {Data: []byte("console.log(1)")},
		"assets/noise-abc123.js":   {Data: noiseBytes(4096)},
		"assets/font-abc123.woff2": {Data: noiseBytes(4096)},
		"assets/image-abc123.png":  {Data: []byte(gzipTestPNG)},
	}
}

func decodeGzip(t *testing.T, body []byte) []byte {
	t.Helper()
	zr, err := gzip.NewReader(bytes.NewReader(body))
	if err != nil {
		t.Fatalf("body is not gzip: %v", err)
	}
	out, err := io.ReadAll(zr)
	if err != nil {
		t.Fatalf("gzip body does not decode: %v", err)
	}
	return out
}

func TestAdminUIContentEncoding(t *testing.T) {
	h := newAdminUIHandler(gzipTestDist(), true)
	const browserEncodings = "gzip, deflate, br, zstd"
	const html = "text/html; charset=utf-8"

	for _, tc := range []struct {
		name           string
		method         string
		target         string
		accept         string
		acceptEncoding string // "-" sends no Accept-Encoding header
		wantGzip       bool
		wantVary       bool
		wantType       string
		wantCache      string
		wantBody       string
	}{
		{"script gzip", http.MethodGet, "/assets/app-abc123.js", "", browserEncodings, true, true, "javascript", cacheImmutable, gzipTestScript},
		{"script no header", http.MethodGet, "/assets/app-abc123.js", "", "-", false, true, "javascript", cacheImmutable, gzipTestScript},
		{"script empty header", http.MethodGet, "/assets/app-abc123.js", "", "", false, true, "javascript", cacheImmutable, gzipTestScript},
		{"script gzip refused", http.MethodGet, "/assets/app-abc123.js", "", "gzip;q=0, deflate", false, true, "javascript", cacheImmutable, gzipTestScript},
		{"script identity only", http.MethodGet, "/assets/app-abc123.js", "", "identity", false, true, "javascript", cacheImmutable, gzipTestScript},
		{"script identity refused", http.MethodGet, "/assets/app-abc123.js", "", "identity;q=0, gzip", true, true, "javascript", cacheImmutable, gzipTestScript},
		{"script wildcard", http.MethodGet, "/assets/app-abc123.js", "", "*", true, true, "javascript", cacheImmutable, gzipTestScript},
		{"stylesheet gzip", http.MethodGet, "/assets/app-abc123.css", "", browserEncodings, true, true, "text/css", cacheImmutable, gzipTestStyle},
		{"script HEAD gzip", http.MethodHead, "/assets/app-abc123.js", "", browserEncodings, true, true, "javascript", cacheImmutable, ""},
		{"script HEAD identity", http.MethodHead, "/assets/app-abc123.js", "", "-", false, true, "javascript", cacheImmutable, ""},
		{"index gzip", http.MethodGet, "/", browserAccept, browserEncodings, true, true, html, cacheNoCache, gzipTestIndexHTML},
		{"index HEAD gzip", http.MethodHead, "/", browserAccept, browserEncodings, true, true, html, cacheNoCache, ""},
		{"index file gzip", http.MethodGet, "/index.html", "", browserEncodings, true, true, html, cacheNoCache, gzipTestIndexHTML},
		{"deep link fallback gzip", http.MethodGet, "/accounts/abc", browserAccept, browserEncodings, true, true, html, cacheNoCache, gzipTestIndexHTML},
		{"deep link fallback identity", http.MethodGet, "/accounts/abc", browserAccept, "-", false, true, html, cacheNoCache, gzipTestIndexHTML},
		{"tiny file stays identity", http.MethodGet, "/assets/tiny-abc123.js", "", browserEncodings, false, false, "javascript", cacheImmutable, "console.log(1)"},
		{"tiny root file stays identity", http.MethodGet, "/manifest.json", "", browserEncodings, false, false, "application/json", cacheNoCache, `{"name":"Kiro"}`},
		{"incompressible script stays identity", http.MethodGet, "/assets/noise-abc123.js", "", browserEncodings, false, false, "javascript", cacheImmutable, string(noiseBytes(4096))},
		{"font stays identity", http.MethodGet, "/assets/font-abc123.woff2", "", browserEncodings, false, false, "font/woff2", cacheImmutable, string(noiseBytes(4096))},
		{"image stays identity", http.MethodGet, "/assets/image-abc123.png", "", browserEncodings, false, false, "image/png", cacheImmutable, gzipTestPNG},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(tc.method, tc.target, nil)
			if tc.accept != "" {
				req.Header.Set("Accept", tc.accept)
			}
			if tc.acceptEncoding != "-" {
				req.Header.Set("Accept-Encoding", tc.acceptEncoding)
			}
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			res := rec.Result()

			if res.StatusCode != http.StatusOK {
				t.Fatalf("status %d, want 200", res.StatusCode)
			}
			if got := res.Header.Get("Content-Type"); !strings.Contains(got, tc.wantType) {
				t.Fatalf("Content-Type %q, want %q", got, tc.wantType)
			}
			if got := res.Header.Get("Cache-Control"); got != tc.wantCache {
				t.Fatalf("Cache-Control %q, want %q", got, tc.wantCache)
			}
			if got := res.Header.Values("Vary"); tc.wantVary != (len(got) == 1 && got[0] == "Accept-Encoding") || (!tc.wantVary && len(got) != 0) {
				t.Fatalf("Vary %q, want Accept-Encoding: %v", got, tc.wantVary)
			}
			encoding := res.Header.Get("Content-Encoding")
			if (tc.wantGzip && encoding != "gzip") || (!tc.wantGzip && encoding != "") {
				t.Fatalf("Content-Encoding %q, want gzip: %v", encoding, tc.wantGzip)
			}

			// HEAD advertises the length GET sends.
			wantLength := rec.Body.Len()
			if tc.method == http.MethodHead {
				if rec.Body.Len() != 0 {
					t.Fatalf("HEAD wrote a %d-byte body", rec.Body.Len())
				}
				getReq := req.Clone(req.Context())
				getReq.Method = http.MethodGet
				getRec := httptest.NewRecorder()
				h.ServeHTTP(getRec, getReq)
				wantLength = getRec.Body.Len()
			}
			if got := res.Header.Get("Content-Length"); got != strconv.Itoa(wantLength) {
				t.Fatalf("Content-Length %q, want %d", got, wantLength)
			}
			if tc.method == http.MethodHead {
				return
			}

			body := rec.Body.Bytes()
			if tc.wantGzip {
				if len(body) >= len(tc.wantBody) {
					t.Fatalf("gzip body is %d bytes, not smaller than the %d-byte file", len(body), len(tc.wantBody))
				}
				body = decodeGzip(t, body)
			}
			if !bytes.Equal(body, []byte(tc.wantBody)) {
				t.Fatalf("body differs from the file (%d bytes, want %d)", len(body), len(tc.wantBody))
			}
		})
	}
}

func TestAdminUIContentEncodingNotFound(t *testing.T) {
	h := newAdminUIHandler(gzipTestDist(), true)

	// A missing hashed asset is still a 404, and the not-found page is sent uncoded.
	for _, target := range []string{"/assets/missing.js", "/assets/"} {
		req := httptest.NewRequest(http.MethodGet, target, nil)
		req.Header.Set("Accept", browserAccept)
		req.Header.Set("Accept-Encoding", "gzip")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusNotFound {
			t.Fatalf("%s: status %d, want 404", target, rec.Code)
		}
		if got := rec.Header().Get("Content-Encoding"); got != "" {
			t.Fatalf("%s: Content-Encoding %q on a 404", target, got)
		}
	}

	// An API client that hits an unknown path keeps the plain 404, uncoded.
	req := httptest.NewRequest(http.MethodGet, "/unknown", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	assertPlainNotFound(t, rec, "/unknown (gzip)")
	if got := rec.Header().Get("Content-Encoding"); got != "" {
		t.Fatalf("/unknown: Content-Encoding %q on a 404", got)
	}

	// POST is the API's plain 404 whatever the client accepts.
	req = httptest.NewRequest(http.MethodPost, "/assets/app-abc123.js", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	assertPlainNotFound(t, rec, "POST /assets/app-abc123.js")
}

func TestAdminUIRangeOnGzipResponse(t *testing.T) {
	h := newAdminUIHandler(gzipTestDist(), true)

	full := httptest.NewRequest(http.MethodGet, "/assets/app-abc123.js", nil)
	full.Header.Set("Accept-Encoding", "gzip")
	fullRec := httptest.NewRecorder()
	h.ServeHTTP(fullRec, full)
	coded := fullRec.Body.Bytes()

	// The range selects from the coded bytes, the representation this response carries.
	req := httptest.NewRequest(http.MethodGet, "/assets/app-abc123.js", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	req.Header.Set("Range", "bytes=0-9")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusPartialContent {
		t.Fatalf("status %d, want 206", rec.Code)
	}
	if got := rec.Header().Get("Content-Encoding"); got != "gzip" {
		t.Fatalf("Content-Encoding %q, want gzip", got)
	}
	if want := fmt.Sprintf("bytes 0-9/%d", len(coded)); rec.Header().Get("Content-Range") != want {
		t.Fatalf("Content-Range %q, want %q", rec.Header().Get("Content-Range"), want)
	}
	if rec.Header().Get("Content-Length") != "10" || !bytes.Equal(rec.Body.Bytes(), coded[:10]) {
		t.Fatalf("range body %x (Content-Length %q), want the first 10 coded bytes", rec.Body.Bytes(), rec.Header().Get("Content-Length"))
	}

	// An unsatisfiable range is an uncoded error.
	req = httptest.NewRequest(http.MethodGet, "/assets/app-abc123.js", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	req.Header.Set("Range", "bytes=999999-")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusRequestedRangeNotSatisfiable {
		t.Fatalf("status %d, want 416", rec.Code)
	}
	if got := rec.Header().Get("Content-Encoding"); got != "" {
		t.Fatalf("416: Content-Encoding %q", got)
	}
}

// A failed precondition is a 412 with no body: it must not keep the gzip response's coding and
// length, or the server closes the connection short of the length it announced.
func TestAdminUIPreconditionFailedOnGzipResponse(t *testing.T) {
	srv := httptest.NewServer(newAdminUIHandler(gzipTestDist(), true))
	defer srv.Close()
	req, _ := http.NewRequest(http.MethodGet, srv.URL+"/assets/app-abc123.js", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	req.Header.Set("If-Match", `"v1"`)
	resp, err := srv.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("reading the 412 body: %v", err)
	}
	if resp.StatusCode != http.StatusPreconditionFailed {
		t.Fatalf("status %d, want 412", resp.StatusCode)
	}
	if got := resp.Header.Get("Content-Encoding"); got != "" {
		t.Fatalf("412: Content-Encoding %q", got)
	}
	if len(body) != 0 || resp.ContentLength > 0 {
		t.Fatalf("412: body %d bytes, Content-Length %d", len(body), resp.ContentLength)
	}
}
