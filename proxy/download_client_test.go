package proxy

import (
	"encoding/base64"
	"encoding/binary"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"kiro-proxy/config"
	"kiro-proxy/updater"
)

// httpProxyWithLogin is an HTTP proxy that answers every request for user:secret with releases
// and reports the host it was asked for.
func httpProxyWithLogin(t *testing.T, releases http.Handler, asked chan<- string) string {
	t.Helper()
	want := "Basic " + base64.StdEncoding.EncodeToString([]byte("user:secret"))
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Proxy-Authorization") != want {
			w.WriteHeader(http.StatusProxyAuthRequired)
			return
		}
		asked <- "http " + r.Host
		releases.ServeHTTP(w, r)
	}))
	t.Cleanup(srv.Close)
	return strings.Replace(srv.URL, "http://", "http://user:secret@", 1)
}

// socksProxyWithLogin is a SOCKS5 proxy that takes user:secret, reports the host it was asked
// for and connects every tunnel to target.
func socksProxyWithLogin(t *testing.T, target string, asked chan<- string) string {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })
	field := func(r io.Reader) string {
		size := make([]byte, 1)
		if _, err := io.ReadFull(r, size); err != nil {
			return ""
		}
		value := make([]byte, size[0])
		_, _ = io.ReadFull(r, value)
		return string(value)
	}
	serve := func(conn net.Conn) {
		defer conn.Close()
		_, _ = io.ReadFull(conn, make([]byte, 1)) // version
		field(conn)                               // methods
		_, _ = conn.Write([]byte{5, 2})
		_, _ = io.ReadFull(conn, make([]byte, 1)) // version
		if user, password := field(conn), field(conn); user != "user" || password != "secret" {
			_, _ = conn.Write([]byte{1, 1})
			return
		}
		_, _ = conn.Write([]byte{1, 0})
		_, _ = io.ReadFull(conn, make([]byte, 4)) // version, CONNECT, reserved, host name
		host, port := field(conn), make([]byte, 2)
		_, _ = io.ReadFull(conn, port)
		if host == "" || binary.BigEndian.Uint16(port) != 80 {
			return
		}
		asked <- "socks5 " + host
		upstream, err := net.Dial("tcp", target)
		if err != nil {
			return
		}
		defer upstream.Close()
		_, _ = conn.Write([]byte{5, 0, 0, 1, 0, 0, 0, 0, 0, 0})
		go func() { _, _ = io.Copy(upstream, conn) }()
		_, _ = io.Copy(conn, upstream)
	}
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			go serve(conn)
		}
	}()
	return (&url.URL{Scheme: "socks5", User: url.UserPassword("user", "secret"), Host: ln.Addr().String()}).String()
}

// TestUpdateDownloadsThroughTheGlobalProxy: releases.test exists only behind the proxies, and
// the proxy is set, then changed, after the updater was made.
func TestUpdateDownloadsThroughTheGlobalProxy(t *testing.T) {
	h := setupUpdateTest(t)
	client := NewDownloadClient()
	asked := make(chan string, 16)

	first := testRelease(t, "99.0.0", "from the HTTP proxy")
	second := httptest.NewServer(testRelease(t, "99.0.1", "from the SOCKS proxy"))
	t.Cleanup(second.Close)
	httpProxy := httpProxyWithLogin(t, first, asked)
	socksProxy := socksProxyWithLogin(t, second.Listener.Addr().String(), asked)

	h.SetUpdater(testUpdaterWithClient(t, "http://releases.test", false, client), func() {})
	for _, step := range []struct{ proxy, version, asked string }{
		{httpProxy, "99.0.0", "http releases.test"},
		{socksProxy, "99.0.1", "socks5 releases.test"},
	} {
		if err := config.UpdateProxySettings(step.proxy); err != nil {
			t.Fatal(err)
		}
		if rec := adminRequest(t, h, http.MethodPost, "/update", `{"version":"`+step.version+`"}`); rec.Code != http.StatusAccepted {
			t.Fatalf("start %s: status %d: %s", step.version, rec.Code, rec.Body.String())
		}
		waitForUpdate(t, h, updater.StateReady)
		if got := <-asked; got != step.asked {
			t.Fatalf("version %s came through %q, want %q", step.version, got, step.asked)
		}
		for len(asked) > 0 {
			<-asked
		}
	}
}
