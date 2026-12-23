package proxy

import (
	"net/http"
	"net/url"
	"time"

	"kiro-proxy/config"
)

// NewDownloadClient is the client the server fetches its own GitHub release files with: the
// update and the public link's helper. Every request reads the global proxy again, so a change
// in Settings applies to the next download. With none set, HTTPS_PROXY and the like apply.
func NewDownloadClient() *http.Client {
	transport := buildKiroTransport("")
	transport.Proxy = func(req *http.Request) (*url.URL, error) {
		if proxyURL := config.GetProxyURL(); proxyURL != "" {
			return url.Parse(proxyURL)
		}
		return http.ProxyFromEnvironment(req)
	}
	//! Same reason as buildKiroTransport: HTTP/2 through a proxy's tunnel is unreliable.
	transport.ForceAttemptHTTP2 = false
	// A slow link gets ten minutes.
	return &http.Client{Timeout: 10 * time.Minute, Transport: transport}
}
