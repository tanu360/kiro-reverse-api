package proxy

import (
	"net/http"
	"strconv"
	"strings"
)

// acceptsGzipResponse reports whether a gzip-coded response suits the request's Accept-Encoding
// (RFC 9110 section 12.5.3). A request without the header, or with an empty one, gets identity.
// gzip wins when it is acceptable (q > 0) and ranked at least as high as an explicitly listed
// identity; "*" stands in for either one when it is not listed by name.
func acceptsGzipResponse(header http.Header) bool {
	values := header.Values("Accept-Encoding")
	if len(values) == 0 {
		return false
	}
	qvalues := map[string]float64{}
	for _, value := range values {
		for entry := range strings.SplitSeq(value, ",") {
			coding, params, _ := strings.Cut(entry, ";")
			coding = strings.ToLower(strings.TrimSpace(coding))
			if coding == "" {
				continue
			}
			if coding == "x-gzip" {
				coding = "gzip"
			}
			qvalues[coding] = parseQValue(params)
		}
	}
	gzipQ, ok := qvalues["gzip"]
	if !ok {
		gzipQ = qvalues["*"]
	}
	identityQ, ok := qvalues["identity"]
	if !ok {
		identityQ = qvalues["*"]
	}
	return gzipQ > 0 && gzipQ >= identityQ
}

// parseQValue reads the weight from a coding's parameters, 1 when there is none. A malformed or
// out-of-range weight counts as 0, so a coding the client did not clearly accept is never sent.
func parseQValue(params string) float64 {
	for param := range strings.SplitSeq(params, ";") {
		name, value, _ := strings.Cut(strings.TrimSpace(param), "=")
		if !strings.EqualFold(strings.TrimSpace(name), "q") {
			continue
		}
		q, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
		if err != nil || !(q >= 0 && q <= 1) {
			return 0
		}
		return q
	}
	return 1
}
