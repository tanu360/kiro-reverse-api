package proxy

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/http/httptrace"
	"reflect"
	"strings"
	"sync"
	"testing"

	"kiro-proxy/config"
	"kiro-proxy/proxypool"
)

const (
	testRuntimeHost    = "runtime.us-east-1.kiro.dev"
	testManagementHost = "management.us-east-1.kiro.dev"
	testQHost          = "q.us-east-1.amazonaws.com"
	testCWHost         = "codewhisperer.us-east-1.amazonaws.com"
	unknownOperation   = `{"__type":"com.amazon.coral.service#UnknownOperationException"}`
)

var errTestDial = &net.OpError{Op: "dial", Net: "tcp", Err: errors.New("connection refused")}

// dialTimeout is a dial that ran into its deadline.
type dialTimeout struct{}

func (dialTimeout) Error() string   { return "dial tcp: i/o timeout" }
func (dialTimeout) Timeout() bool   { return true }
func (dialTimeout) Temporary() bool { return true }

// domainAnswer is how a test host behaves: err without a connection, or an answer.
type domainAnswer struct {
	err       error
	connected bool
	status    int
	body      string
}

// stubDomains answers every Kiro call, chat and REST, by host, and returns the hosts called. A
// host without an answer works.
func stubDomains(t *testing.T, answers map[string]domainAnswer) *[]string {
	t.Helper()
	var hosts []string
	answer := func(req *http.Request) (*http.Response, error) {
		hosts = append(hosts, req.URL.Host)
		if req.Host != req.URL.Host {
			t.Errorf("Host header %q for %q", req.Host, req.URL.Host)
		}
		a, ok := answers[req.URL.Host]
		if trace := httptrace.ContextClientTrace(req.Context()); a.connected && trace != nil {
			trace.GotConn(httptrace.GotConnInfo{})
		}
		if a.err != nil {
			return nil, a.err
		}
		if ok {
			return jsonResponse(a.status, a.body), nil
		}
		switch req.URL.Path {
		case "/generateAssistantResponse":
			frames := append(awsEventStreamFrame(t, "assistantResponseEvent", map[string]interface{}{"content": "hi"}), meteringFrame(t)...)
			return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(bytes.NewReader(frames)), Header: make(http.Header)}, nil
		case "/mcp":
			return jsonResponse(http.StatusOK, `{"result":{"content":[{"type":"text","text":"{\"results\":[]}"}]}}`), nil
		case "/ListAvailableProfiles":
			return jsonResponse(http.StatusOK, `{"profiles":[{"arn":"`+upstreamTestUSArn+`"}]}`), nil
		}
		return jsonResponse(http.StatusOK, `{}`), nil
	}
	stubRestTransport(t, answer)
	old := kiroHttpStore.Load()
	kiroHttpStore.Store(&http.Client{Transport: roundTripFunc(answer)})
	t.Cleanup(func() { kiroHttpStore.Store(old) })
	return &hosts
}

func domainTestAccount() *config.Account {
	return &config.Account{ID: "domains", AccessToken: "token", AuthMethod: "social", ProfileArn: upstreamTestUSArn}
}

func chatForTest() (string, error) {
	text := ""
	err := CallKiroAPIContext(context.Background(), domainTestAccount(), testKiroPayload(), &KiroStreamCallback{
		OnText: func(s string, _ bool) { text += s },
	})
	return text, err
}

// domainCalls are the calls that exist on both domains, with their hosts on each.
var domainCalls = map[string]struct {
	kiro, aws string
	run       func() error
}{
	"chat": {testRuntimeHost, testQHost, func() error { _, err := chatForTest(); return err }},
	"web search": {testRuntimeHost, testQHost, func() error {
		_, err := performKiroWebSearch(context.Background(), domainTestAccount(), "kiro", 0)
		return err
	}},
	"usage":  {testManagementHost, testCWHost, func() error { _, err := GetUsageLimits(domainTestAccount()); return err }},
	"models": {testManagementHost, testQHost, func() error { _, err := ListAvailableModels(domainTestAccount()); return err }},
	"profiles": {testManagementHost, testCWHost, func() error {
		_, err := listAvailableProfiles(context.Background(), domainTestAccount(), "us-east-1")
		return err
	}},
	"overage status": {testManagementHost, testQHost, func() error { _, err := FetchOverageStatus(domainTestAccount()); return err }},
}

func TestBrokenHostMovesTheCallToTheOtherDomain(t *testing.T) {
	broken := map[string]domainAnswer{
		"dial refused":      {err: errTestDial},
		"dial timeout":      {err: dialTimeout{}},
		"DNS":               {err: &net.DNSError{Err: "no such host", Name: testRuntimeHost, IsNotFound: true}},
		"connection reset":  {err: io.ErrUnexpectedEOF, connected: true},
		"500":               {status: 500, body: `{"message":"internal"}`},
		"503":               {status: 503, body: "Service Unavailable"},
		"unknown operation": {status: 400, body: unknownOperation},
		"not found":         {status: 404, body: "<UnknownOperationException/>"},
	}
	for callName, call := range domainCalls {
		for failure, answer := range broken {
			for _, chosen := range []string{config.APIDomainKiro, config.APIDomainAmazonaws} {
				t.Run(callName+"/"+failure+"/"+chosen, func(t *testing.T) {
					initUpstreamTest(t)
					setUpstreamForTest(t, config.UpstreamConfig{APIDomain: chosen})
					first, second := call.kiro, call.aws
					if chosen == config.APIDomainAmazonaws {
						first, second = second, first
					}
					hosts := stubDomains(t, map[string]domainAnswer{first: answer})

					if err := call.run(); err != nil {
						t.Fatalf("the other domain works, but the call failed: %v", err)
					}
					if want := []string{first, second}; !reflect.DeepEqual(*hosts, want) {
						t.Fatalf("hosts = %v, want %v", *hosts, want)
					}

					//! Only a host nothing could connect to is remembered: the next call skips it.
					*hosts = nil
					if err := call.run(); err != nil {
						t.Fatal(err)
					}
					want := []string{first, second}
					if answer.err != nil && !answer.connected {
						want = []string{second}
					}
					if !reflect.DeepEqual(*hosts, want) {
						t.Fatalf("second call: hosts = %v, want %v", *hosts, want)
					}

					//! With the toggle off only the chosen domain is used, down or not.
					if err := config.UpdateEndpointFallback(false); err != nil {
						t.Fatal(err)
					}
					*hosts = nil
					if err := call.run(); err == nil && callName != "chat" {
						t.Fatal("the call left the chosen domain with fallback off")
					}
					for _, host := range *hosts {
						if (host == testRuntimeHost || host == testManagementHost) != (chosen == config.APIDomainKiro) {
							t.Fatalf("fallback off called %s on %s", host, chosen)
						}
					}
				})
			}
		}
	}
}

func TestVerdictsStayOnTheChosenDomain(t *testing.T) {
	verdicts := map[string]domainAnswer{
		"401":       {status: 401, body: `{"message":"Invalid token"}`},
		"403":       {status: 403, body: `{"message":"forbidden"}`},
		"suspended": {status: 500, body: `{"reason":"TEMPORARILY_SUSPENDED"}`},
		"429":       {status: 429, body: `{"message":"Too many requests"}`},
		"400":       {status: 400, body: `{"message":"Improperly formed request."}`},
		"overflow":  {status: 400, body: `{"message":"Input is too long.","reason":"CONTENT_LENGTH_EXCEEDS_THRESHOLD"}`},
	}
	for callName, call := range domainCalls {
		for name, answer := range verdicts {
			t.Run(callName+"/"+name, func(t *testing.T) {
				initUpstreamTest(t)
				hosts := stubDomains(t, map[string]domainAnswer{call.kiro: answer})
				err := call.run()
				if err == nil {
					t.Fatal("the verdict was lost")
				}
				for _, host := range *hosts {
					if host != call.kiro {
						t.Fatalf("a %d went on to %s: %v", answer.status, host, err)
					}
				}
			})
		}
	}
}

func TestSetUserPreferenceFallsBack(t *testing.T) {
	initUpstreamTest(t)
	hosts := stubDomains(t, map[string]domainAnswer{testManagementHost: {err: errTestDial}})
	if _, err := SetOverageStatus(domainTestAccount(), true); err != nil {
		t.Fatalf("SetOverageStatus: %v", err)
	}
	//! The switch, then the re-read, which already knows the host is down.
	if want := []string{testManagementHost, testQHost, testQHost}; !reflect.DeepEqual(*hosts, want) {
		t.Fatalf("hosts = %v, want %v", *hosts, want)
	}
}

// TestChatTriesStayBounded: with both domains broken a request makes three tries, as it did
// with one domain, and never dials a dead host twice.
func TestChatTriesStayBounded(t *testing.T) {
	for name, tc := range map[string]struct {
		answers  map[string]domainAnswer
		prefer   string
		fallback bool
		want     []string
	}{
		"both answer 500": {map[string]domainAnswer{testRuntimeHost: {status: 500}, testQHost: {status: 500}, testCWHost: {status: 500}}, "auto", true,
			[]string{testRuntimeHost, testQHost, testCWHost}},
		"both dead": {map[string]domainAnswer{testRuntimeHost: {err: errTestDial}, testQHost: {err: errTestDial}, testCWHost: {err: errTestDial}}, "auto", true,
			[]string{testRuntimeHost, testQHost, testCWHost}},
		"both time out": {map[string]domainAnswer{testRuntimeHost: {err: dialTimeout{}}, testQHost: {err: dialTimeout{}}, testCWHost: {err: dialTimeout{}}}, "auto", true,
			[]string{testRuntimeHost, testQHost}},
		"Automatic, fallback off, dead": {map[string]domainAnswer{testRuntimeHost: {err: errTestDial}}, "auto", false,
			[]string{testRuntimeHost}},
		"one endpoint, fallback off": {map[string]domainAnswer{testRuntimeHost: {status: 500}}, "amazonq", false,
			[]string{testRuntimeHost}},
		"no answer in time from a host that has the request": {map[string]domainAnswer{testRuntimeHost: {err: dialTimeout{}, connected: true}}, "auto", true,
			[]string{testRuntimeHost}},
	} {
		t.Run(name, func(t *testing.T) {
			initUpstreamTest(t)
			if err := config.UpdatePreferredEndpoint(tc.prefer); err != nil {
				t.Fatal(err)
			}
			if err := config.UpdateEndpointFallback(tc.fallback); err != nil {
				t.Fatal(err)
			}
			hosts := stubDomains(t, tc.answers)
			if _, err := chatForTest(); err == nil {
				t.Fatal("no error")
			}
			if !reflect.DeepEqual(*hosts, tc.want) {
				t.Fatalf("hosts = %v, want %v", *hosts, tc.want)
			}
		})
	}
}

func TestDomainFallbackStopsWithTheClientAndTheProxy(t *testing.T) {
	initUpstreamTest(t)
	ctx, cancel := context.WithCancel(context.Background())
	hosts := stubDomains(t, map[string]domainAnswer{})
	hang := roundTripFunc(func(req *http.Request) (*http.Response, error) {
		*hosts = append(*hosts, req.URL.Host)
		cancel()
		return nil, req.Context().Err()
	})
	kiroHttpStore.Store(&http.Client{Transport: hang})
	kiroRestHttpStore.Store(&http.Client{Transport: hang})
	_ = CallKiroAPIContext(ctx, domainTestAccount(), testKiroPayload(), &KiroStreamCallback{})
	if want := []string{testRuntimeHost}; !reflect.DeepEqual(*hosts, want) {
		t.Fatalf("a client that left: hosts = %v, want %v", *hosts, want)
	}
	if hostIsDown("https://" + testRuntimeHost) {
		t.Fatal("a client that left marked the host down")
	}

	//! A dead proxy says nothing about Kiro's hosts, and the other domain would dial it again.
	proxyURL, accepted := countingDeadProxy(t)
	account := domainTestAccount()
	account.ProxyURL = proxyURL
	if _, err := GetUsageLimits(account); err == nil {
		t.Fatal("no error through a dead proxy")
	}
	if n := accepted.Load(); n != 1 {
		t.Fatalf("the dead proxy was dialed %d times, want once", n)
	}
	if hostIsDown("https://" + testManagementHost) {
		t.Fatal("a dead proxy marked the host down")
	}
}

// TestNoDomainFallbackAfterOutput: a stream that breaks after text reached the client ends there.
func TestNoDomainFallbackAfterOutput(t *testing.T) {
	initUpstreamTest(t)
	hosts := stubDomains(t, nil)
	kiroHttpStore.Store(&http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		*hosts = append(*hosts, req.URL.Host)
		frame := awsEventStreamFrame(t, "assistantResponseEvent", map[string]interface{}{"content": "half"})
		return &http.Response{StatusCode: http.StatusOK, Header: make(http.Header),
			Body: io.NopCloser(io.MultiReader(bytes.NewReader(frame), errorReader{io.ErrUnexpectedEOF}))}, nil
	})})
	text, err := chatForTest()
	if err == nil || text != "half" {
		t.Fatalf("text %q, err %v", text, err)
	}
	if want := []string{testRuntimeHost}; !reflect.DeepEqual(*hosts, want) {
		t.Fatalf("hosts = %v, want %v", *hosts, want)
	}
}

type errorReader struct{ err error }

func (r errorReader) Read([]byte) (int, error) { return 0, r.err }

// TestAPIKeyChatHasOneDomain: an API key's chat lives only on the Kiro CLI runtime.
func TestAPIKeyChatHasOneDomain(t *testing.T) {
	initUpstreamTest(t)
	setUpstreamForTest(t, config.UpstreamConfig{APIDomain: config.APIDomainAmazonaws})
	hosts := stubDomains(t, map[string]domainAnswer{testRuntimeHost: {err: errTestDial}})
	account := &config.Account{ID: "key", AuthMethod: config.AuthMethodAPIKey, KiroApiKey: "ksk_x", Region: "us-east-1"}
	if err := CallKiroAPIContext(context.Background(), account, testKiroPayload(), &KiroStreamCallback{}); err == nil {
		t.Fatal("no error")
	}
	if want := []string{testRuntimeHost}; !reflect.DeepEqual(*hosts, want) {
		t.Fatalf("hosts = %v, want %v", *hosts, want)
	}
}

func TestEndpointNameTellsTheOtherDomain(t *testing.T) {
	initUpstreamTest(t)
	ep := kiroEndpoints[0]
	if got := endpointName(ep, domainTestAccount(), config.APIDomainKiro); got != "Kiro IDE" {
		t.Errorf("chosen domain: %q", got)
	}
	if got := endpointName(ep, domainTestAccount(), config.APIDomainAmazonaws); !strings.HasPrefix(got, "Kiro IDE") || !strings.Contains(got, "amazonaws.com") {
		t.Errorf("other domain: %q", got)
	}
}

// TestProxyThatCannotReachTheHostTriesTheOtherDomain: the proxy works, its tunnel to one host does not.
func TestProxyThatCannotReachTheHostTriesTheOtherDomain(t *testing.T) {
	for name, tc := range map[string]struct {
		run  func(*config.Account) error
		want []string
	}{
		"chat": {func(a *config.Account) error {
			return CallKiroAPIContext(context.Background(), a, testKiroPayload(), &KiroStreamCallback{})
		}, []string{testRuntimeHost + ":443", testQHost + ":443"}},
		"usage": {func(a *config.Account) error { _, err := GetUsageLimits(a); return err }, []string{testManagementHost + ":443", testCWHost + ":443"}},
	} {
		t.Run(name, func(t *testing.T) {
			initUpstreamTest(t)
			stubDomains(t, nil)
			var mu sync.Mutex
			var tunnels []string
			proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				mu.Lock()
				tunnels = append(tunnels, r.Host)
				mu.Unlock()
				w.WriteHeader(http.StatusBadGateway)
			}))
			defer proxy.Close()
			account := domainTestAccount()
			account.ProxyURL = proxy.URL
			if err := tc.run(account); err == nil {
				t.Fatal("no error")
			}
			mu.Lock()
			defer mu.Unlock()
			if !reflect.DeepEqual(tunnels, tc.want) {
				t.Fatalf("tunnels = %v, want %v", tunnels, tc.want)
			}
			for _, host := range []string{testRuntimeHost, testManagementHost, testQHost, testCWHost} {
				if hostIsDown("https://" + host) {
					t.Errorf("one account's proxy marked %s down for every account", host)
				}
			}
		})
	}

	t.Run("pool proxy", func(t *testing.T) {
		for kind, want := range map[string]string{
			proxypool.KindTunnel:  testQHost,
			proxypool.KindTLS:     testQHost,
			proxypool.KindSOCKS:   testQHost,
			proxypool.KindConnect: testRuntimeHost,
			proxypool.KindAuth:    testRuntimeHost,
		} {
			initUpstreamTest(t)
			hosts := stubDomains(t, map[string]domainAnswer{testRuntimeHost: {err: &proxypool.ProxyError{ProxyID: "p", Kind: kind}}})
			_, _ = chatForTest()
			if len(*hosts) < 2 || (*hosts)[1] != want {
				t.Errorf("%s: hosts = %v, want %s second", kind, *hosts, want)
			}
		}
	})
}

// TestThrottleInsideTheStreamStaysOnTheChosenDomain: Kiro answered, so its host works.
func TestThrottleInsideTheStreamStaysOnTheChosenDomain(t *testing.T) {
	initUpstreamTest(t)
	hosts := stubDomains(t, nil)
	kiroHttpStore.Store(&http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		*hosts = append(*hosts, req.URL.Host)
		frame := awsEventStreamFrameWithHeaders(t, map[string]string{
			":message-type":   "exception",
			":exception-type": "ThrottlingException",
		}, map[string]interface{}{"message": "Too many requests"})
		return &http.Response{StatusCode: http.StatusOK, Header: make(http.Header), Body: io.NopCloser(bytes.NewReader(frame))}, nil
	})})
	if _, err := chatForTest(); err == nil {
		t.Fatal("no error")
	}
	for _, host := range *hosts {
		if host != testRuntimeHost {
			t.Fatalf("hosts = %v, want only %s", *hosts, testRuntimeHost)
		}
	}
}

// TestSkippedDeadHostIsNoTry: Amazon Q first, both of its hosts dead, CodeWhisperer still works.
func TestSkippedDeadHostIsNoTry(t *testing.T) {
	initUpstreamTest(t)
	if err := config.UpdatePreferredEndpoint("amazonq"); err != nil {
		t.Fatal(err)
	}
	hosts := stubDomains(t, map[string]domainAnswer{testRuntimeHost: {err: errTestDial}, testQHost: {err: errTestDial}})
	if _, err := chatForTest(); err != nil {
		t.Fatalf("hosts %v: %v", *hosts, err)
	}
	if want := []string{testRuntimeHost, testQHost, testCWHost}; !reflect.DeepEqual(*hosts, want) {
		t.Fatalf("hosts = %v, want %v", *hosts, want)
	}
}

// TestDomainChangeForgetsProfileFailures: the other domain's hosts were never asked.
func TestDomainChangeForgetsProfileFailures(t *testing.T) {
	initUpstreamTest(t)
	if err := config.UpdateEndpointFallback(false); err != nil {
		t.Fatal(err)
	}
	account := domainTestAccount()
	account.ID, account.ProfileArn = "profile-after-domain-change", ""
	stubRestTransport(t, func(req *http.Request) (*http.Response, error) {
		if strings.HasSuffix(req.URL.Host, "kiro.dev") {
			return jsonResponse(http.StatusBadRequest, unknownOperation), nil
		}
		return jsonResponse(http.StatusOK, `{"profiles":[{"arn":"`+upstreamTestUSArn+`"}]}`), nil
	})
	if _, err := resolveProfileArnAcrossRegions(t.Context(), account); err == nil {
		t.Fatal("no error on kiro.dev")
	}
	setUpstreamForTest(t, config.UpstreamConfig{APIDomain: config.APIDomainAmazonaws})
	if arn, err := resolveProfileArnAcrossRegions(t.Context(), account); err != nil || arn != upstreamTestUSArn {
		t.Fatalf("after the change: %q, %v", arn, err)
	}
}
