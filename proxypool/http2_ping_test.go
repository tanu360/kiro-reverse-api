package proxypool

import (
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// blackHole forwards TCP connections to target until cut drops every byte of the ones open then,
// without closing them: what a client sees when the other end is gone.
type blackHole struct {
	net.Listener
	mu      sync.Mutex
	current *atomic.Bool
	dialed  atomic.Int32
}

func newBlackHole(t *testing.T, target string) *blackHole {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	b := &blackHole{Listener: listener, current: new(atomic.Bool)}
	t.Cleanup(func() { listener.Close() })
	go func() {
		for {
			client, err := listener.Accept()
			if err != nil {
				return
			}
			server, err := net.Dial("tcp", target)
			if err != nil {
				client.Close()
				continue
			}
			t.Cleanup(func() { client.Close(); server.Close() })
			b.dialed.Add(1)
			b.mu.Lock()
			dead := b.current
			b.mu.Unlock()
			forward := func(dst, src net.Conn) {
				buf := make([]byte, 4096)
				for {
					n, err := src.Read(buf)
					if err != nil {
						return
					}
					if !dead.Load() {
						_, _ = dst.Write(buf[:n])
					}
				}
			}
			go forward(server, client)
			go forward(client, server)
		}
	}()
	return b
}

func (b *blackHole) cut() {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.current.Store(true)
	b.current = new(atomic.Bool)
}

// pingTestClient is an HTTP/2 client to handler through a blackHole, with fast pings.
func pingTestClient(t *testing.T, handler http.HandlerFunc) (*http.Client, string, *blackHole) {
	t.Helper()
	oldAfter, oldTimeout := http2PingAfter, http2PingTimeout
	http2PingAfter, http2PingTimeout = 100*time.Millisecond, 700*time.Millisecond
	t.Cleanup(func() { http2PingAfter, http2PingTimeout = oldAfter, oldTimeout })

	server := httptest.NewUnstartedServer(handler)
	server.EnableHTTP2 = true
	server.StartTLS()
	t.Cleanup(func() { server.CloseClientConnections(); server.Close() })
	hole := newBlackHole(t, server.Listener.Addr().String())
	transport := &http.Transport{ForceAttemptHTTP2: true, TLSClientConfig: server.Client().Transport.(*http.Transport).TLSClientConfig.Clone()}
	PingHTTP2(transport)
	t.Cleanup(transport.CloseIdleConnections)
	return &http.Client{Transport: transport}, "https://" + hole.Addr().String(), hole
}

func TestPingKeepsASilentLiveStream(t *testing.T) {
	client, url, _ := pingTestClient(t, func(w http.ResponseWriter, r *http.Request) {
		//! Silent before the headers and again before the body, each for longer than a ping round.
		time.Sleep(1200 * time.Millisecond)
		w.WriteHeader(http.StatusOK)
		w.(http.Flusher).Flush()
		time.Sleep(1200 * time.Millisecond)
		_, _ = io.WriteString(w, "answer")
	})
	resp, err := client.Get(url)
	if err != nil {
		t.Fatalf("a silent, live connection was cut before the headers: %v", err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil || string(body) != "answer" || resp.ProtoMajor != 2 {
		t.Fatalf("body %q over HTTP/%d, err %v", body, resp.ProtoMajor, err)
	}
}

func TestPingEndsARequestOnADeadConnection(t *testing.T) {
	for _, headersFirst := range []bool{false, true} {
		started := make(chan struct{})
		client, url, hole := pingTestClient(t, func(w http.ResponseWriter, r *http.Request) {
			if headersFirst {
				w.WriteHeader(http.StatusOK)
				w.(http.Flusher).Flush()
			}
			close(started)
			<-r.Context().Done()
		})
		go func() { <-started; time.Sleep(50 * time.Millisecond); hole.cut() }()
		begin := time.Now()
		resp, err := client.Get(url)
		if err == nil {
			_, err = io.ReadAll(resp.Body)
			resp.Body.Close()
		}
		if !IsLostHTTP2Connection(err) {
			t.Fatalf("headers first %t: err = %v, want the lost connection", headersFirst, err)
		}
		if waited := time.Since(begin); waited > 10*time.Second {
			t.Fatalf("headers first %t: noticed only after %v", headersFirst, waited)
		}
	}
}

func TestPingDropsADeadIdleConnection(t *testing.T) {
	client, url, hole := pingTestClient(t, func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "ok") })
	get := func() error {
		resp, err := client.Get(url)
		if err != nil {
			return err
		}
		defer resp.Body.Close()
		_, err = io.ReadAll(resp.Body)
		return err
	}
	if err := get(); err != nil {
		t.Fatal(err)
	}
	hole.cut()
	time.Sleep(1500 * time.Millisecond)
	if err := get(); err != nil {
		t.Fatalf("the next request got the dead connection: %v", err)
	}
	if n := hole.dialed.Load(); n != 2 {
		t.Fatalf("%d connections, want a second one", n)
	}
}

func TestAConnectionTheServerClosedIsLost(t *testing.T) {
	err := errors.New(`http2: server sent GOAWAY and closed the connection; LastStreamID=1, ErrCode=ENHANCE_YOUR_CALM, debug="too_many_pings"`)
	if !IsLostHTTP2Connection(err) || IsLostHTTP2Connection(errors.New("http2: stream error")) {
		t.Fatal("only a closed connection is a lost one")
	}
}
