package proxypool

import (
	"net/http"
	"strings"
	"time"
)

//! A connection whose other end vanished (a NAT that forgot it, a dead route) looks exactly like a
//! model that thinks: both are silent. Only a PING tells them apart, since a live server answers it
//! while the turn is still silent. Without one, a request on a dead connection waited minutes for
//! the header or body deadline, and an idle dead one sat in the pool for the next request.
//! It is not a limit on how long the model may stay silent.

var (
	http2PingAfter   = 30 * time.Second
	http2PingTimeout = 15 * time.Second
)

// PingHTTP2 makes t check a silent HTTP/2 connection with a PING and close it when no answer
// comes. HTTP/1.1, which every outbound proxy route uses, has no PING; there TCP keep-alive does
// this, more slowly.
func PingHTTP2(t *http.Transport) {
	t.HTTP2 = &http.HTTP2Config{SendPingTimeout: http2PingAfter, PingTimeout: http2PingTimeout}
}

// IsLostHTTP2Connection reports whether err is a request that ended because its connection did not
// answer a PING, or because the server closed it (GOAWAY), which it also does to a client it
// thinks sends too many. net/http has no typed error for either.
func IsLostHTTP2Connection(err error) bool {
	return err != nil && (strings.Contains(err.Error(), "http2: client connection lost") ||
		strings.Contains(err.Error(), "http2: server sent GOAWAY and closed the connection"))
}
