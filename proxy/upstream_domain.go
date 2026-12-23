package proxy

import (
	"context"
	"errors"
	"fmt"
	"net/http/httptrace"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"kiro-proxy/auth"
	"kiro-proxy/config"
	"kiro-proxy/logger"
	"kiro-proxy/proxypool"
)

// Kiro serves the same operations on two domains. On amazonaws.com one host takes them all
// (kiroQAPIBase, or codewhisperer.us-east-1 where a call names it); on kiro.dev chat and MCP
// live on one host and the account calls (usage, models, profiles, preferences) on another. A
// call on the wrong one answers UnknownOperationException.
const (
	kiroQAPIBase = "https://q.us-east-1.amazonaws.com"

	kiroRuntimeService    = "runtime"
	kiroManagementService = "management"

	// hostDownFor is how long a host nothing could connect to is tried last, so that a dead
	// domain costs one request the failed dial and not every request.
	hostDownFor = 5 * time.Minute
)

// downHosts maps a host that could not be connected to, to the time.Time it counts as down until.
var downHosts sync.Map

// kiroDevHost is service's kiro.dev host in region.
func kiroDevHost(service, region string) string {
	region = strings.ToLower(strings.TrimSpace(region))
	if !kiroRegionPattern.MatchString(region) {
		region = defaultKiroRegion
	}
	return service + "." + region + ".kiro.dev"
}

// domainURL is awsURL, a us-east-1 amazonaws.com URL, in region and on domain. Path and query
// stay the same on both. A URL that is not on a Kiro host at Amazon passes through.
func domainURL(domain, service, awsURL, region string) string {
	awsURL = regionalizeURLForRegion(awsURL, region)
	if domain != config.APIDomainKiro {
		return awsURL
	}
	u, err := url.Parse(awsURL)
	if err != nil || !isAmazonawsDataPlaneHost(u.Host) {
		return awsURL
	}
	u.Host = kiroDevHost(service, region)
	return u.String()
}

// apiDomains lists the domains a call may use, in the order to try them: the one chosen in
// Settings and, with endpoint fallback on, the other. It is read per call, so a change applies
// to the next one. A URL that is the same on both has one domain.
func apiDomains(service, awsURL, region string) []string {
	chosen, other := config.GetAPIDomain(), config.APIDomainAmazonaws
	if chosen == other {
		other = config.APIDomainKiro
	}
	chosenURL, otherURL := domainURL(chosen, service, awsURL, region), domainURL(other, service, awsURL, region)
	if chosenURL == otherURL || !config.GetEndpointFallback() {
		return []string{chosen}
	}
	if hostIsDown(chosenURL) && !hostIsDown(otherURL) {
		return []string{other, chosen}
	}
	return []string{chosen, other}
}

// acrossDomains runs one account or MCP call on the chosen domain and, when that host does not
// work, once more on the other. call makes the whole request to the URL it gets, with ctx.
func acrossDomains(ctx context.Context, service, awsURL, region string, call func(ctx context.Context, url string) error) error {
	domains := apiDomains(service, awsURL, region)
	for i, domain := range domains {
		target := domainURL(domain, service, awsURL, region)
		callCtx, connected := watchConnect(ctx)
		err := call(callCtx, target)
		if err == nil || ctx.Err() != nil || !isHostFailure(err) {
			return err
		}
		if isUpstreamTransportError(err) && !connected() {
			markHostDown(target, err)
		}
		if i+1 == len(domains) {
			return err
		}
		logger.Warnf("[Upstream] %s failed (%s), trying %s", hostOf(target), proxypool.LogText(err),
			hostOf(domainURL(domains[i+1], service, awsURL, region)))
	}
	return nil
}

// kiroHTTPError is an answer of Kiro's other than 200. from names the endpoint of a chat call.
type kiroHTTPError struct {
	status int
	body   string
	from   string
}

func (e *kiroHTTPError) Error() string {
	if e.from != "" {
		return fmt.Sprintf("HTTP %d from %s: %s", e.status, e.from, e.body)
	}
	return fmt.Sprintf("HTTP %d: %s", e.status, e.body)
}

// isHostFailure reports an error that says something about the host a call went to, so the same
// call can work on the other domain: no answer came, or isHostFailureStatus.
func isHostFailure(err error) bool {
	if failure, atProxy := proxypool.Describe(err); atProxy {
		//! A proxy that refuses the tunnel, or a TLS handshake that fails inside it, can be about
		//! this host only. A dead proxy is not: the other domain would be dialed through it too.
		switch failure.Kind {
		case proxypool.KindTunnel, proxypool.KindSOCKS, proxypool.KindTLS:
			return true
		}
		return false
	}
	if isUpstreamTransportError(err) {
		return true
	}
	var answer *kiroHTTPError
	return errors.As(err, &answer) && isHostFailureStatus(answer.status, answer.body)
}

// isHostFailureStatus reports an answer from a host that is broken or does not serve the
// operation. Any other answer is about the account or the request and is the same on both domains.
func isHostFailureStatus(status int, body string) bool {
	if isSuspensionAnswer(status, body) {
		return false
	}
	return status >= 500 || (status == 400 || status == 404) && strings.Contains(body, "UnknownOperationException")
}

// watchConnect returns a context for requests and a function that reports whether one of them
// got a connection. Without one, DNS, the dial or the TLS handshake failed.
func watchConnect(ctx context.Context) (context.Context, func() bool) {
	var connected atomic.Bool
	return httptrace.WithClientTrace(ctx, &httptrace.ClientTrace{
		GotConn: func(httptrace.GotConnInfo) { connected.Store(true) },
	}), connected.Load
}

// markHostDown makes every account try rawURL's host last for a while. err is why nothing could
// connect to it; a proxy that cannot reach the host says nothing about the accounts not using it.
func markHostDown(rawURL string, err error) {
	if _, atProxy := proxypool.Describe(err); atProxy {
		return
	}
	downHosts.Store(hostOf(rawURL), time.Now().Add(hostDownFor))
}

func hostIsDown(rawURL string) bool {
	until, ok := downHosts.Load(hostOf(rawURL))
	return ok && time.Now().Before(until.(time.Time))
}

func hostOf(rawURL string) string {
	u, err := url.Parse(rawURL)
	if err != nil {
		return ""
	}
	return u.Host
}

// regionOverrideMismatch reports whether a global region override sends this account's calls
// somewhere other than its own region. Kiro answers a wrong data-plane region with 403
// "Invalid token" and a wrong OIDC region fails the refresh, so an auth error then says nothing
// about the account. A ban would outlive clearing the override, so callers only cool it.
func regionOverrideMismatch(account *config.Account) bool {
	if account == nil {
		return false
	}
	if region := config.GetAPIRegionOverride(); region != "" && region != kiroAccountRegion(account, "") {
		return true
	}
	return auth.AuthRegionOverrideMismatch(account)
}

func isAmazonawsDataPlaneHost(host string) bool {
	if host == "codewhisperer.us-east-1.amazonaws.com" {
		return true
	}
	region, ok := strings.CutPrefix(host, "q.")
	if !ok {
		return false
	}
	region, ok = strings.CutSuffix(region, ".amazonaws.com")
	return ok && kiroRegionPattern.MatchString(region)
}
