package proxy

import (
	"bytes"
	"io/fs"
	"kiro-proxy/ui"
	"mime"
	"net/http"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/klauspost/compress/gzip"
)

const (
	adminUIAssetPrefix = "assets/"
	adminUIIndexFile   = "index.html"

	cacheNoCache   = "no-cache"
	cacheImmutable = "public, max-age=31536000, immutable"

	// adminUIGzipMinSize is gzhttp's default threshold: below it the gzip framing eats the gain.
	adminUIGzipMinSize = 1024
)

// adminUI serves the admin app at the site root, and the answer for a path the server knows
// it does not have.
type adminUI interface {
	http.Handler
	serveNotFound(w http.ResponseWriter, r *http.Request)
}

// defaultAdminUI serves the admin UI embedded in the binary. Tests replace it with a fixture.
var defaultAdminUI = sync.OnceValue(func() adminUI {
	d, ok := ui.Dist()
	return newAdminUIHandler(d, ok)
})

// adminUIHandler serves the admin single-page app at the site root. Hashed files under
// /assets/ are cached for a year; any other page a browser asks for falls back to index.html
// so the client router can resolve deep links. The proxy API, /admin/api/* and /health are
// routed before this handler, which only sees what nothing else matched.
//
// Text files are sent gzip-coded to clients that accept it. Each file is read and compressed
// once, on its first request, and kept in memory: the build is fixed for the life of the binary,
// and compressing all of it up front would slow the first page load for chunks (syntax
// highlighting grammars) most sessions never fetch.
type adminUIHandler struct {
	files map[string]func() (*adminUIFile, error)
	index *adminUIFile
}

// adminUIFile is one build file as served: its bytes, its type, and its gzip coding when that is
// smaller. gzip is nil for files already compressed (images, fonts) or too small to gain.
type adminUIFile struct {
	contentType string
	raw         []byte
	gzip        []byte
}

func newAdminUIHandler(dist fs.FS, built bool) adminUI {
	if !built {
		return adminUINotBuiltHandler{}
	}
	files := map[string]func() (*adminUIFile, error){}
	err := fs.WalkDir(dist, ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.Type().IsRegular() {
			files[name] = sync.OnceValues(func() (*adminUIFile, error) { return loadAdminUIFile(dist, name) })
		}
		return nil
	})
	load, ok := files[adminUIIndexFile]
	if err != nil || !ok {
		return adminUINotBuiltHandler{}
	}
	index, err := load()
	if err != nil {
		return adminUINotBuiltHandler{}
	}
	return &adminUIHandler{files: files, index: index}
}

func loadAdminUIFile(dist fs.FS, name string) (*adminUIFile, error) {
	raw, err := fs.ReadFile(dist, name)
	if err != nil {
		return nil, err
	}
	// The type comes from the file's own name, as ServeContent would have chosen it: ServeContent
	// would otherwise sniff the gzip bytes and call a script application/x-gzip.
	contentType := mime.TypeByExtension(path.Ext(name))
	if name == adminUIIndexFile {
		contentType = "text/html; charset=utf-8"
	}
	if contentType == "" {
		contentType = http.DetectContentType(raw)
	}
	f := &adminUIFile{contentType: contentType, raw: raw}
	if len(raw) >= adminUIGzipMinSize && compressibleType(contentType) {
		f.gzip = gzipIfSmaller(raw)
	}
	return f, nil
}

// compressibleType reports whether a file of this type gains from gzip. Images other than SVG,
// fonts and archives are compressed formats already.
func compressibleType(contentType string) bool {
	mediaType, _, err := mime.ParseMediaType(contentType)
	if err != nil {
		return false
	}
	if strings.HasPrefix(mediaType, "text/") {
		return true
	}
	switch mediaType {
	case "application/javascript", "application/json", "application/manifest+json", "application/xml", "image/svg+xml":
		return true
	}
	return false
}

// gzipIfSmaller compresses raw at the best level, which costs only once per file, and returns nil
// when the result is not smaller.
func gzipIfSmaller(raw []byte) []byte {
	var buf bytes.Buffer
	zw, err := gzip.NewWriterLevel(&buf, gzip.BestCompression)
	if err != nil {
		return nil
	}
	if _, err := zw.Write(raw); err != nil {
		return nil
	}
	if err := zw.Close(); err != nil || buf.Len() >= len(raw) {
		return nil
	}
	return buf.Bytes()
}

// apiNotFound is the proxy's plain 404 for a path nothing serves, the body it always had.
func apiNotFound(w http.ResponseWriter) {
	http.Error(w, "Not Found", http.StatusNotFound)
}

// wantsHTML reports whether the request is a browser page load. Only those fall back to the
// app: an API client that hits an unknown path keeps getting a plain 404, not a web page.
func wantsHTML(r *http.Request) bool {
	return strings.Contains(r.Header.Get("Accept"), "text/html")
}

func (h *adminUIHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	//! The app shares the root with the proxy API: a POST to a path nothing serves is the
	//! API's plain 404, as before the UI moved here, never a 405 from the app.
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		apiNotFound(w)
		return
	}

	rel := strings.TrimPrefix(r.URL.Path, "/")
	name := path.Clean(rel)
	if rel == "" {
		name = "."
	}
	if !fs.ValidPath(name) {
		h.serveNotFound(w, r)
		return
	}

	//! A missing hashed asset is a 404, never the index with a 200: a stale index.html would
	//! otherwise be cached as a script or stylesheet and break the page until the cache expires.
	if strings.HasPrefix(rel, adminUIAssetPrefix) {
		if !strings.HasPrefix(name, adminUIAssetPrefix) || !h.serveFile(w, r, name, cacheImmutable) {
			h.serveNotFound(w, r)
		}
		return
	}

	if name != "." && h.serveFile(w, r, name, cacheNoCache) {
		return
	}
	if !wantsHTML(r) {
		apiNotFound(w)
		return
	}
	h.serveIndex(w, r)
}

// serveFile writes the named file if it is a regular file in the build and reports whether it did.
func (h *adminUIHandler) serveFile(w http.ResponseWriter, r *http.Request, name, cacheControl string) bool {
	load, ok := h.files[name]
	if !ok {
		return false
	}
	f, err := load()
	if err != nil {
		return false
	}
	serveAdminUIFile(w, r, name, f, cacheControl)
	return true
}

func (h *adminUIHandler) serveIndex(w http.ResponseWriter, r *http.Request) {
	serveAdminUIFile(w, r, adminUIIndexFile, h.index, cacheNoCache)
}

// serveNotFound answers a path the server knows it does not have. A browser page load gets the
// app with a 404 status, and the app's router shows its not-found page. Any other request gets
// the plain 404, so a script or stylesheet is never handed HTML.
func (h *adminUIHandler) serveNotFound(w http.ResponseWriter, r *http.Request) {
	if (r.Method != http.MethodGet && r.Method != http.MethodHead) || !wantsHTML(r) {
		apiNotFound(w)
		return
	}
	header := w.Header()
	header.Set("Content-Type", h.index.contentType)
	header.Set("Cache-Control", cacheNoCache)
	header.Set("Content-Length", strconv.Itoa(len(h.index.raw)))
	w.WriteHeader(http.StatusNotFound)
	if r.Method != http.MethodHead {
		_, _ = w.Write(h.index.raw)
	}
}

// serveAdminUIFile writes f, gzip-coded when the file has a gzip coding and the client accepts
// it. HEAD gets the same headers as GET. A Range request is applied by ServeContent to the bytes
// actually sent, the coded ones for a gzip response: a range selects from the representation,
// and its content coding is part of it (RFC 9110 sections 8.4 and 14).
func serveAdminUIFile(w http.ResponseWriter, r *http.Request, name string, f *adminUIFile, cacheControl string) {
	header := w.Header()
	header.Set("Content-Type", f.contentType)
	header.Set("Cache-Control", cacheControl)
	body := f.raw
	if f.gzip != nil {
		header.Add("Vary", "Accept-Encoding")
		if acceptsGzipResponse(r.Header) {
			header.Set("Content-Encoding", "gzip")
			body = f.gzip
			w = gzipFileWriter{ResponseWriter: w, length: len(f.gzip)}
		}
	}
	//! ServeContent, not ServeFile: ServeFile redirects requests for index.html to the directory.
	http.ServeContent(w, r, name, time.Time{}, bytes.NewReader(body))
}

// gzipFileWriter settles the headers of a gzip-coded file once ServeContent picks the status.
type gzipFileWriter struct {
	http.ResponseWriter
	length int
}

func (w gzipFileWriter) WriteHeader(code int) {
	switch code {
	case http.StatusOK:
		//! ServeContent leaves Content-Length out once Content-Encoding is set, expecting a
		//! writer that compresses on the fly. The coded bytes are final, so their length is known.
		w.Header().Set("Content-Length", strconv.Itoa(w.length))
	case http.StatusPartialContent:
		// ServeContent sets the length of the range it sends.
	default:
		//! A bodyless answer (412 from If-Match) carries neither the coding nor its length, or the
		//! server would close the connection short of the length it announced.
		w.Header().Del("Content-Encoding")
		w.Header().Del("Content-Length")
	}
	w.ResponseWriter.WriteHeader(code)
}

func (w gzipFileWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

// adminUINotBuiltHandler answers browser page loads when the binary was built without ui/dist.
type adminUINotBuiltHandler struct{}

const adminUINotBuiltPage = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Kiro Proxy admin UI not built</title>
<style>
body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem;color:#1f2328;background:#fff}
@media (prefers-color-scheme:dark){body{color:#e6edf3;background:#0d1117}code{background:#161b22}}
code{background:#f6f8fa;padding:.1rem .3rem;border-radius:4px}
</style>
</head>
<body>
<h1>Kiro Proxy admin UI not built</h1>
<p>This binary was built without the admin UI. The proxy API still works.</p>
<p>To build the UI, run <code>cd ui &amp;&amp; pnpm install &amp;&amp; pnpm build</code>, then rebuild the Go binary.</p>
<p>The Docker image always includes the UI.</p>
</body>
</html>
`

func (adminUINotBuiltHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if (r.Method != http.MethodGet && r.Method != http.MethodHead) || !wantsHTML(r) {
		apiNotFound(w)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusServiceUnavailable)
	w.Write([]byte(adminUINotBuiltPage))
}

// serveNotFound gives a browser the page that explains the missing UI, as on every other path.
func (h adminUINotBuiltHandler) serveNotFound(w http.ResponseWriter, r *http.Request) {
	h.ServeHTTP(w, r)
}

// redirectLegacyAdminPath moves a page URL from the old /admin/ base (a bookmark, an installed
// app's start URL) to the same page at the root, query kept. /admin/api/* is the admin API and
// never reaches this.
func redirectLegacyAdminPath(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		apiNotFound(w)
		return
	}
	//! Leading slashes and backslashes are dropped, so /admin//evil.example or /admin/\evil.example
	//! cannot become a protocol-relative redirect to another host.
	target := "/" + strings.TrimLeft(strings.TrimPrefix(r.URL.Path, "/admin"), "/\\")
	if r.URL.RawQuery != "" {
		target += "?" + r.URL.RawQuery
	}
	http.Redirect(w, r, target, http.StatusMovedPermanently)
}
