package proxy

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"hash/crc32"
	"io"
	"kiro-proxy/config"
	"kiro-proxy/logger"
	"kiro-proxy/proxypool"
	"kiro-proxy/textfmt"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/google/uuid"
)

const (
	//! Upstream drops cluster in time, so an immediate retry tends to hit the same blip.
	streamRetryBackoff           = 700 * time.Millisecond
	maxStreamAttemptsPerEndpoint = 2
	maxEventStreamMessageSize    = 16 * 1024 * 1024
)

// streamRetryWait is every wait before a retry: a stream retry on one endpoint and the
// backoff before the next try of a request. Tests replace it to skip the waits.
var streamRetryWait = waitForStreamRetry

type kiroEndpoint struct {
	URL       string
	Origin    string
	AmzTarget string
	Name      string
}

var kiroEndpoints = []kiroEndpoint{
	{
		URL:       "https://q.us-east-1.amazonaws.com/generateAssistantResponse",
		Origin:    "AI_EDITOR",
		AmzTarget: "",
		Name:      "Kiro IDE",
	},
	{
		URL:       "https://codewhisperer.us-east-1.amazonaws.com/generateAssistantResponse",
		Origin:    "AI_EDITOR",
		AmzTarget: "AmazonCodeWhispererStreamingService.GenerateAssistantResponse",
		Name:      "CodeWhisperer",
	},
	{
		URL:       "https://q.us-east-1.amazonaws.com/generateAssistantResponse",
		Origin:    "AI_EDITOR",
		AmzTarget: "AmazonQDeveloperStreamingService.SendMessage",
		Name:      "AmazonQ",
	},
}

var kiroCLIEndpoint = kiroEndpoint{
	//! API key accounts use the headless Kiro CLI runtime (AWS JSON 1.0), not the IDE hosts.
	URL:       "https://runtime.us-east-1.kiro.dev/",
	Origin:    "KIRO_CLI",
	AmzTarget: "AmazonCodeWhispererStreamingService.GenerateAssistantResponse",
	Name:      "Kiro CLI",
}

var kiroHttpStore atomic.Pointer[http.Client]
var kiroRestHttpStore atomic.Pointer[http.Client]

var proxyClientCache sync.Map

// maxUpstreamErrorBytes bounds how much of a non-200 upstream body is kept for
// the error message and quota checks.
const maxUpstreamErrorBytes = 64 << 10

func init() {
	InitKiroHttpClient("")
}

func GetClientForProxy(proxyURL string) *http.Client {
	if c, ok := poolClientFor(proxyURL, true); ok {
		return c
	}
	return outboundStreamClient(proxyURL)
}

// outboundStreamClient is the stream client through an account's own or the global proxy, or direct ("").
func outboundStreamClient(proxyURL string) *http.Client {
	if proxyURL == "" {
		return kiroHttpStore.Load()
	}
	if cached, ok := proxyClientCache.Load(proxyURL); ok {
		return cached.(*http.Client)
	}
	client := boundOutboundProxy(newKiroStreamClient(proxyURL), proxyURL)
	proxyClientCache.Store(proxyURL, client)
	return client
}

func GetRestClientForProxy(proxyURL string) *http.Client {
	if c, ok := poolClientFor(proxyURL, false); ok {
		return c
	}
	return outboundRestClient(proxyURL)
}

// outboundRestClient is outboundStreamClient's REST client.
func outboundRestClient(proxyURL string) *http.Client {
	if proxyURL == "" {
		return kiroRestHttpStore.Load()
	}
	cacheKey := "rest:" + proxyURL
	if cached, ok := proxyClientCache.Load(cacheKey); ok {
		return cached.(*http.Client)
	}
	client := boundOutboundProxy(&http.Client{
		Timeout:   30 * time.Second,
		Transport: buildKiroTransport(proxyURL),
	}, proxyURL)
	proxyClientCache.Store(cacheKey, client)
	return client
}

// ResolveAccountProxyURL is the account's route: its own proxy, then the
// proxy pool, then the global proxy, then direct ("").
func ResolveAccountProxyURL(account *config.Account) string {
	return proxypool.Default().ResolveURL(account)
}

func buildKiroTransport(proxyURL string) *http.Transport {
	t := &http.Transport{
		//! Go's DefaultTransport bounds: a zero Transport has no dial or TLS handshake deadline.
		DialContext:         (&net.Dialer{Timeout: 30 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
		TLSHandshakeTimeout: 10 * time.Second,
		MaxIdleConns:        100,
		MaxIdleConnsPerHost: 20,
		IdleConnTimeout:     90 * time.Second,
		DisableCompression:  false,
		ForceAttemptHTTP2:   true,
	}
	if proxyURL != "" {
		if u, err := url.Parse(proxyURL); err == nil {
			t.Proxy = http.ProxyURL(u)

			//! Proxied streaming requests are forced to HTTP/1.1 to avoid broken HTTP/2 tunnels.
			t.ForceAttemptHTTP2 = false
		}
	} else {
		t.Proxy = http.ProxyFromEnvironment
	}
	proxypool.KeepConnectAnswer(t)
	proxypool.PingHTTP2(t)
	return t
}

func InitKiroHttpClient(proxyURL string) {
	kiroHttpStore.Store(boundOutboundProxy(newKiroStreamClient(proxyURL), proxyURL))

	restClient := &http.Client{
		Timeout:   30 * time.Second,
		Transport: buildKiroTransport(proxyURL),
	}
	kiroRestHttpStore.Store(boundOutboundProxy(restClient, proxyURL))
}

// boundOutboundProxy gives a client that dials through an account's own or the global proxy
// the pool's deadline for the way to a connection. Without it a proxy that accepts and never
// answers the CONNECT held each try for Go's full minute before the request could fail over.
func boundOutboundProxy(client *http.Client, proxyURL string) *http.Client {
	if proxyURL != "" {
		client.Transport = proxypool.BoundConnectReporting(client.Transport, proxyURL)
	}
	return client
}

type KiroPayload struct {
	HostedSearchTools map[string]bool `json:"-"`
	// HostedSearchResults is how many results each hosted search keeps, 0 for
	// defaultWebSearchResults; Chat's web_search_options sets it.
	HostedSearchResults int `json:"-"`
	ConversationState   struct {
		AgentContinuationId string `json:"agentContinuationId,omitempty"`
		AgentTaskType       string `json:"agentTaskType,omitempty"`
		ChatTriggerType     string `json:"chatTriggerType"`
		ConversationID      string `json:"conversationId"`
		CurrentMessage      struct {
			UserInputMessage KiroUserInputMessage `json:"userInputMessage"`
		} `json:"currentMessage"`
		History []KiroHistoryMessage `json:"history,omitempty"`
	} `json:"conversationState"`
	ProfileArn                   string                 `json:"profileArn,omitempty"`
	InferenceConfig              *InferenceConfig       `json:"inferenceConfig,omitempty"`
	AdditionalModelRequestFields map[string]interface{} `json:"additionalModelRequestFields,omitempty"`

	//! Sanitized upstream tool names are mapped back before responses reach the client.
	ToolNameMap map[string]string `json:"-"`
	// StructuredOutput routes the request through callKiroStructured (JSON output requests).
	StructuredOutput *structuredOutputSpec `json:"-"`
	// StopSequences end the answer where one starts; Kiro has none, see output_limits.go.
	StopSequences []string `json:"-"`
	// ForcedToolChoice is "any" or "tool" when the client's tool_choice requires a tool call;
	// see tool_choice_call.go.
	ForcedToolChoice string `json:"-"`
	// SingleToolCall is set when the client turned parallel tool use off or declared legacy
	// functions; see parallel_tool_calls.go.
	SingleToolCall bool `json:"-"`
	// LegacyFunctionCall is set when a Chat client declared legacy functions: its reply carries
	// function_call, not tool_calls; see openai_legacy_functions.go.
	LegacyFunctionCall bool `json:"-"`
}

type KiroUserInputMessage struct {
	Content                 string                   `json:"content"`
	ModelID                 string                   `json:"modelId,omitempty"`
	Origin                  string                   `json:"origin"`
	Images                  []KiroImage              `json:"images,omitempty"`
	Documents               []KiroDocument           `json:"documents,omitempty"`
	UserInputMessageContext *UserInputMessageContext `json:"userInputMessageContext,omitempty"`
}

type UserInputMessageContext struct {
	Tools       []KiroToolWrapper `json:"tools,omitempty"`
	ToolResults []KiroToolResult  `json:"toolResults,omitempty"`
}

type KiroToolWrapper struct {
	ToolSpecification struct {
		Name        string      `json:"name"`
		Description string      `json:"description"`
		InputSchema InputSchema `json:"inputSchema"`
	} `json:"toolSpecification"`
}

type InputSchema struct {
	JSON interface{} `json:"json"`
}

type KiroToolResult struct {
	ToolUseID string              `json:"toolUseId"`
	Content   []KiroResultContent `json:"content"`
	Status    string              `json:"status"`
	// Name is the tool name the result itself carries (a legacy function message); narration
	// uses it when no call in the history names the result.
	Name string `json:"-"`
}

type KiroResultContent struct {
	Text string `json:"text"`
}

type KiroImage struct {
	Format string `json:"format"`
	Source struct {
		Bytes string `json:"bytes"`
	} `json:"source"`
}

type KiroHistoryMessage struct {
	UserInputMessage         *KiroUserInputMessage         `json:"userInputMessage,omitempty"`
	AssistantResponseMessage *KiroAssistantResponseMessage `json:"assistantResponseMessage,omitempty"`
}

type KiroAssistantResponseMessage struct {
	Content  string        `json:"content"`
	ToolUses []KiroToolUse `json:"toolUses,omitempty"`
	// Reasoning holds the signed thinking and redacted_thinking blocks a client sent back, in
	// order. CreateResponse takes them all as reasoning items; generateAssistantResponse takes
	// one, as reasoningContent (MarshalJSON). Content never carries thinking.
	Reasoning []KiroReasoningBlock `json:"-"`
}

// MarshalJSON writes the message as generateAssistantResponse takes it. Its reasoningContent
// holds a single block, so it is sent only for a message that replays exactly one: half of a
// turn's reasoning is not sent. CreateResponse builds its request from Reasoning instead.
func (m KiroAssistantResponseMessage) MarshalJSON() ([]byte, error) {
	type wire KiroAssistantResponseMessage
	out := struct {
		wire
		ReasoningContent *kiroReasoningContent `json:"reasoningContent,omitempty"`
	}{wire: wire(m)}
	if len(m.Reasoning) == 1 {
		out.ReasoningContent = m.Reasoning[0].wire()
	}
	return json.Marshal(out)
}

// KiroReasoningBlock is one block of earlier reasoning: thinking text with its signature, or
// encrypted (redacted) reasoning.
type KiroReasoningBlock struct {
	Text            string
	Signature       string
	RedactedContent string
}

// kiroReasoningContent is a reasoning block as Kiro takes it back, in the shape of Bedrock's
// ReasoningContentBlock: generateAssistantResponse's reasoningContent, and the
// encrypted_content of a CreateResponse reasoning item.
type kiroReasoningContent struct {
	ReasoningText   *kiroReasoningText `json:"reasoningText,omitempty"`
	RedactedContent string             `json:"redactedContent,omitempty"`
}

type kiroReasoningText struct {
	Text      string `json:"text"`
	Signature string `json:"signature"`
}

func (b KiroReasoningBlock) wire() *kiroReasoningContent {
	if b.RedactedContent != "" {
		return &kiroReasoningContent{RedactedContent: b.RedactedContent}
	}
	return &kiroReasoningContent{ReasoningText: &kiroReasoningText{Text: b.Text, Signature: b.Signature}}
}

type KiroToolUse struct {
	ToolUseID string                 `json:"toolUseId"`
	Name      string                 `json:"name"`
	Input     map[string]interface{} `json:"input"`
}

type InferenceConfig struct {
	MaxTokens   int     `json:"maxTokens,omitempty"`
	Temperature float64 `json:"temperature,omitempty"`
	TopP        float64 `json:"topP,omitempty"`
}

type KiroStreamCallback struct {
	// OnStreamOpen runs when Kiro accepted the request (HTTP 200), before its first event.
	OnStreamOpen func()
	OnText       func(text string, isThinking bool)
	OnToolUse    func(toolUse KiroToolUse)
	// OnToolInput receives a long tool call's arguments as Kiro writes them; OnToolUse then
	// finishes that call. Without it every call arrives whole, through OnToolUse alone.
	OnToolInput func(input KiroToolInput)
	// OnToolCut gives up on a call the model could not finish: the answer ended first, and
	// OnStopReason says why. Its Fragment is all the arguments that came. The client has seen
	// the call only when OnToolInput began it.
	OnToolCut      func(call KiroToolInput)
	OnComplete     func(inputTokens, outputTokens int)
	OnError        func(err error)
	OnCredits      func(credits float64)
	OnContextUsage func(percentage float64)
	OnStopReason   func(reason string)
	// OnRefusal gives the details of a turn that ends in a refusal, before OnStopReason.
	OnRefusal func(refusal kiroRefusal)
	// OnStopSequence names the stop sequence that ended the answer, after OnStopReason("stop_sequence").
	OnStopSequence func(sequence string)
	// OnOutputCut says the output limiter cut the answer, with the output Kiro wrote past the
	// cut (estimated tokens). The client never got it, but OnContextUsage counts it.
	OnOutputCut func(unsentTokens int)
	//! Called only when Kiro itself reports cache counts; both are already part of OnComplete's input total.
	OnCacheUsage func(cacheReadTokens, cacheWriteTokens int)
	// OnThinkingSignature receives a reasoning block's signature; it belongs to the thinking block open now or next.
	OnThinkingSignature func(signature string)
	// OnRedactedThinking receives one block of encrypted reasoning, in stream order.
	OnRedactedThinking func(data string)

	// markupTools maps declared upstream tool names to parameter types; leaked call markup for them is rescued.
	markupTools map[string]map[string]string
	// onFollowupPayload receives each payload a hosted-search round sends after resolving searches.
	onFollowupPayload func(payload *KiroPayload)
	// hostedSearch reports the hosted web searches a reply runs and the rounds that ran them.
	hostedSearch *hostedSearchHooks
}

func setPayloadProfileArnForAccount(payload *KiroPayload, account *config.Account) {
	if payload == nil {
		return
	}
	//! API keys carry no IDE profile; sending a stale ARN would target the wrong principal.
	if config.IsAPIKeyAccount(account) {
		payload.ProfileArn = ""
		return
	}

	payload.ProfileArn = strings.TrimSpace(payload.ProfileArn)
	if account != nil {
		if profileArn := strings.TrimSpace(account.ProfileArn); profileArn != "" {
			payload.ProfileArn = profileArn
		}
	}
}

type singleEndpointKey struct{}

// withSingleEndpoint makes callKiroLegacyAPI ask only the first endpoint. A probe reads the
// first answer; the fallback would repeat a rejection it expects on every endpoint. A host that
// does not work is no answer, so the probe still moves to the other domain.
func withSingleEndpoint(ctx context.Context) context.Context {
	return context.WithValue(ctx, singleEndpointKey{}, true)
}

func endpointsForAccount(account *config.Account) []kiroEndpoint {
	if config.IsAPIKeyAccount(account) {
		return []kiroEndpoint{kiroCLIEndpoint}
	}
	return getSortedEndpoints(config.GetPreferredEndpoint())
}

// kiroEndpointURL is ep on one API domain. Endpoints are declared for us-east-1 at Amazon; the
// profile (or an API key's region) decides the real data plane. The domain swaps only the host,
// so the X-Amz-Target variants work on both.
func kiroEndpointURL(ep kiroEndpoint, account *config.Account, profileArn, domain string) string {
	region := kiroRegionForProfile(account, profileArn)
	//! API keys live on the Kiro CLI runtime, whatever the domain setting says.
	if config.IsAPIKeyAccount(account) {
		return "https://" + kiroDevHost(kiroRuntimeService, region) + "/"
	}
	return domainURL(domain, kiroRuntimeService, ep.URL, region)
}

// chatDomains lists the domains a chat request may use, in the order to try them.
func chatDomains(account *config.Account, ep kiroEndpoint, profileArn string) []string {
	if config.IsAPIKeyAccount(account) {
		return []string{config.APIDomainKiro}
	}
	return apiDomains(kiroRuntimeService, ep.URL, kiroRegionForProfile(account, profileArn))
}

// endpointName is ep's name in logs and attempts. The domain is named only when the request
// left the chosen one, so the attempts show why an endpoint appears twice.
func endpointName(ep kiroEndpoint, account *config.Account, domain string) string {
	if config.IsAPIKeyAccount(account) || domain == config.GetAPIDomain() {
		return ep.Name
	}
	if domain == config.APIDomainKiro {
		return ep.Name + " (kiro.dev)"
	}
	return ep.Name + " (amazonaws.com)"
}

// getSortedEndpoints lists the endpoints to try. Automatic always tries all three: endpoint
// fallback then only decides about the other API domain (apiDomains).
func getSortedEndpoints(preferred string) []kiroEndpoint {
	fallback := config.GetEndpointFallback()

	var primary int
	switch preferred {
	case "kiro":
		primary = 0
	case "codewhisperer":
		primary = 1
	case "amazonq":
		primary = 2
	default:

		return []kiroEndpoint{kiroEndpoints[0], kiroEndpoints[1], kiroEndpoints[2]}
	}

	if !fallback {

		return []kiroEndpoint{kiroEndpoints[primary]}
	}

	result := []kiroEndpoint{kiroEndpoints[primary]}
	for i, ep := range kiroEndpoints {
		if i != primary {
			result = append(result, ep)
		}
	}
	return result
}

func CallKiroAPIContext(ctx context.Context, account *config.Account, payload *KiroPayload, callback *KiroStreamCallback) error {
	noteResponseAccount(ctx, account)
	return callWithToolHistoryFallback(payload, func(p *KiroPayload) error {
		return callKiroAPIContextOnce(ctx, account, p, callback)
	})
}

func callKiroAPIContextOnce(ctx context.Context, account *config.Account, payload *KiroPayload, callback *KiroStreamCallback) error {
	//! ctx is the client request context: a disconnect aborts the upstream stream and frees the account.
	if ctx == nil {
		ctx = context.Background()
	}
	originalProfileArn := ""
	if payload != nil {
		originalProfileArn = payload.ProfileArn
		defer func() {
			payload.ProfileArn = originalProfileArn
		}()
	}
	setPayloadProfileArnForAccount(payload, account)

	if _, err := json.Marshal(payload); err != nil {
		return err
	}

	logKiroPayloadDebug(payload)

	if callback != nil && callback.OnToolUse != nil && len(payload.ToolNameMap) > 0 {
		originalOnToolUse := callback.OnToolUse
		nameMap := payload.ToolNameMap
		wrapped := *callback
		wrapped.OnToolUse = func(tu KiroToolUse) {
			if original, ok := nameMap[tu.Name]; ok {
				tu.Name = original
			}
			originalOnToolUse(tu)
		}
		if onToolInput := callback.OnToolInput; onToolInput != nil {
			wrapped.OnToolInput = func(input KiroToolInput) {
				if original, ok := nameMap[input.Name]; ok {
					input.Name = original
				}
				onToolInput(input)
			}
		}
		callback = &wrapped
	}
	callback = withToolMarkupRescue(callback, payload)

	isAPIKey := config.IsAPIKeyAccount(account)
	if payload != nil && strings.TrimSpace(payload.ProfileArn) == "" && !isAPIKey {
		if profileArn, err := resolveProfileArnContext(ctx, account); err == nil {
			payload.ProfileArn = profileArn
		} else {
			logger.Warnf("[ProfileArn] Failed to resolve profile ARN for %s: %v", accountEmailForLog(account), err)
		}
	}

	if useKiroResponsesAPI(ctx, account, payload.ProfileArn) {
		noteAttemptEndpoint(ctx, kiroResponsesEndpointName)
		payload.ConversationState.CurrentMessage.UserInputMessage.Origin = "AI_EDITOR"
		return callKiroResponsesAPI(ctx, account, payload, callback)
	}

	err := callKiroLegacyAPI(ctx, account, payload, callback)
	if !isReasoningRejection(err) || !legacyReplaysReasoning(payload) {
		return err
	}
	//! A signature Kiro does not accept (from another backend or account, say) would fail every
	//! later turn of the conversation. Kiro checks it before answering, so nothing repeats.
	logger.Warnf("[ThinkingHistory] Kiro rejected the replayed reasoning (%v); retrying without it", err)
	traceEndpointFallback(ctx, account, "", err)
	return callKiroLegacyAPI(ctx, account, withoutReplayedReasoning(payload), callback)
}

// callKiroLegacyAPI sends the payload to generateAssistantResponse, endpoint by endpoint, and
// feeds its events to callback. A 429 that shows Kiro moved the account to CreateResponse
// sends the request there instead.
func callKiroLegacyAPI(ctx context.Context, account *config.Account, payload *KiroPayload, callback *KiroStreamCallback) error {
	isAPIKey := config.IsAPIKeyAccount(account)
	endpoints := endpointsForAccount(account)
	if single, _ := ctx.Value(singleEndpointKey{}).(bool); single && len(endpoints) > 1 {
		endpoints = endpoints[:1]
	}

	//! Requests run under streamCtx: it ends with ctx, but a stream the output limiter cut stays
	//! open for drainCutStream, which reads on for the reply's billing event.
	streamCtx, endStream := upstreamStreamContext(ctx)
	defer func() {
		if endStream != nil {
			endStream(nil)
		}
	}()

	var lastErr error
	var quotaErr *upstreamQuotaError
	var clientErr *upstreamClientError
	//! A 429 USER_REQUEST_RATE_EXCEEDED is what an account Kiro just moved to CreateResponse gets
	//! here; the flag is read again once per call to find out (recheckKiroResponsesAPI).
	rechecked := false

	//! A host that does not work moves the request to the same endpoint on the other domain; any
	//! other failure moves it to the next endpoint. The number of tries stays the number of
	//! endpoints (two for a single one), however the two mix.
	domains := chatDomains(account, endpoints[0], payload.ProfileArn)
	tries := max(len(endpoints), len(domains))
	deadHosts := map[string]bool{}
	epIndex, domainIndex := 0, 0
	nextTarget := func(hostFailed bool) {
		if hostFailed && domainIndex+1 < len(domains) {
			domainIndex++
			return
		}
		epIndex++
	}
endpointLoop:
	for try := 1; try <= tries && epIndex < len(endpoints); try++ {
		ep := endpoints[epIndex]
		epURL := kiroEndpointURL(ep, account, payload.ProfileArn, domains[domainIndex])
		//! Endpoints share hosts, so this one would only repeat the failed dial. Skipping it is no try.
		if deadHosts[hostOf(epURL)] {
			epIndex++
			try--
			continue
		}
		epName := endpointName(ep, account, domains[domainIndex])
		if lastErr != nil {
			traceEndpointFallback(ctx, account, epName, lastErr)
		} else {
			noteAttemptEndpoint(ctx, epName)
		}
		if err := ctx.Err(); err != nil {
			return err
		}

		payload.ConversationState.CurrentMessage.UserInputMessage.Origin = ep.Origin

		reqBody, _ := json.Marshal(payload)
		headerValues := buildStreamingHeaderValues(account, hostOf(epURL))
		invocationID := uuid.New().String()

		for streamAttempt := 1; streamAttempt <= maxStreamAttemptsPerEndpoint; streamAttempt++ {
			if err := ctx.Err(); err != nil {
				return err
			}
			reqCtx, connected := watchConnect(streamCtx)
			//! A request body cannot be reused after an HTTP attempt.
			req, err := http.NewRequestWithContext(reqCtx, "POST", epURL, bytes.NewReader(reqBody))
			if err != nil {
				return err
			}

			req.Header.Set("Accept", "*/*")
			if ep.AmzTarget != "" {
				req.Header.Set("X-Amz-Target", ep.AmzTarget)
			}
			applyKiroBaseHeaders(req, account, headerValues)
			if isAPIKey {
				//! Mirrors Kiro CLI captures: AWS JSON 1.0 body, no IDE agent mode, telemetry opt-out false.
				req.Header.Set("Content-Type", "application/x-amz-json-1.0")
				req.Header.Set("x-amzn-codewhisperer-optout", "false")
			} else {
				req.Header.Set("Content-Type", "application/json")
				req.Header.Set("x-amzn-kiro-agent-mode", "vibe")
				req.Header.Set("x-amzn-codewhisperer-optout", "true")
			}
			req.Header.Set("Amz-Sdk-Request", fmt.Sprintf("attempt=%d; max=%d", streamAttempt, maxStreamAttemptsPerEndpoint))
			req.Header.Set("Amz-Sdk-Invocation-Id", invocationID)

			resp, err := accountClient(account, true).Do(req)
			if err != nil {
				lastErr = err
				if ctxErr := ctx.Err(); ctxErr != nil {
					return ctxErr
				}
				//! Every endpoint takes the same route, so with no pool proxy up the others fail too.
				if isNoHealthyProxyError(err) {
					return noHealthyProxyFailure()
				}
				hostFailed := isHostFailure(err)
				//! Same for an own or global proxy that failed: the next endpoint dials it again. One
				//! that only cannot reach this host may reach the other domain.
				if text, ok := outboundProxyFailure(err); ok && (!hostFailed || domainIndex+1 == len(domains)) {
					logger.Warnf("[KiroAPI] %s: outbound proxy failed (%s): %v", accountEmailForLog(account), text, err)
					return err
				}
				logger.Warnf("[KiroAPI] Endpoint %s failed: %s", epName, proxypool.LogText(err))
				if hostFailed && !connected() {
					markHostDown(epURL, err)
					deadHosts[hostOf(epURL)] = true
				}
				//! A timeout with a connection means Kiro has the request, so it is not sent again. One
				//! without can go to the other domain, but not to one more host that may take as long.
				if !isRetryableStreamError(err) && (connected() || domainIndex+1 == len(domains)) {
					return err
				}
				nextTarget(hostFailed)
				continue endpointLoop
			}

			if resp.StatusCode != 200 {
				//! Error bodies are short JSON; the cap keeps a misbehaving endpoint from filling memory.
				errBody, _ := io.ReadAll(io.LimitReader(resp.Body, maxUpstreamErrorBytes))
				resp.Body.Close()
				noteKiroVersionGate(string(errBody))
				lastErr = &kiroHTTPError{status: resp.StatusCode, body: string(errBody), from: epName}
				//! About the account, not this endpoint or this moment, whatever the status.
				if isSuspensionAnswer(resp.StatusCode, string(errBody)) {
					return &suspendedError{message: lastErr.Error()}
				}
				if domainIndex+1 < len(domains) && isHostFailureStatus(resp.StatusCode, string(errBody)) {
					logger.Warnf("[KiroAPI] Endpoint %s does not work: %v", epName, lastErr)
					nextTarget(true)
					continue endpointLoop
				}
				if isClientHTTPStatus(resp.StatusCode) {
					//! A 4xx can be endpoint-specific, so keep the endpoint fallback; only account-level retries stop.
					clientErr = &upstreamClientError{status: resp.StatusCode, message: lastErr.Error()}
					lastErr = clientErr
					logger.Warnf("[KiroAPI] Endpoint %s rejected request: %v", epName, lastErr)
					//! Asking the other endpoints only made the client wait for the same answer
					//! (5-6 s for all three, live).
					if isRequestContentRejection(clientErr) {
						return clientErr
					}
					nextTarget(false)
					continue endpointLoop
				}
				if resp.StatusCode == http.StatusTooManyRequests {
					delay := retryAfterDuration(resp.Header.Get("Retry-After"), time.Now())
					throttled := !isUsageQuotaExhaustedMessage(string(errBody))
					endpointErr := &upstreamQuotaError{message: lastErr.Error(), retryFor: delay, throttled: throttled}
					quotaErr = quotaErr.merge(endpointErr)
					//! lastErr stays this endpoint's own 429: its attempt and log line name it, not the merged verdict.
					lastErr = endpointErr
					kind := "quota exhausted"
					if throttled {
						kind = "throttled"
					}
					logger.Warnf("[KiroAPI] Endpoint %s %s (429, retry-after %s), trying next...", epName, kind, textfmt.Duration(delay))
					if !rechecked && throttled && strings.Contains(string(errBody), "USER_REQUEST_RATE_EXCEEDED") {
						rechecked = true
						if recheckKiroResponsesAPI(ctx, account, payload.ProfileArn) {
							logger.Warnf("[KiroAPI] %s: Kiro moved this account to CreateResponse; sending the request there", accountEmailForLog(account))
							traceEndpointFallback(ctx, account, kiroResponsesEndpointName, lastErr)
							payload.ConversationState.CurrentMessage.UserInputMessage.Origin = "AI_EDITOR"
							return callKiroResponsesAPI(ctx, account, payload, callback)
						}
					}
				}

				if resp.StatusCode == 401 || resp.StatusCode == 403 || resp.StatusCode == 402 {
					return lastErr
				}
				logger.Warnf("[KiroAPI] Endpoint %s error: %v", epName, lastErr)
				nextTarget(false)
				continue endpointLoop
			}

			if callback != nil && callback.OnStreamOpen != nil {
				callback.OnStreamOpen()
			}
			body := newIdleTimeoutBody(resp.Body, kiroStreamIdleTimeout)
			events := eventStreamSource(body)
			reader := newCutReader(ctx, events)
			emitted, err := consumeKiroEvents(reader.next, callback)
			noteAttemptOutput(ctx, emitted)
			if errors.Is(err, errStreamCut) {
				drainCutStream(ctx, account, reader, body, endStream)
				endStream = nil
				return ctx.Err()
			}
			body.Close()
			if err == nil {
				return nil
			}
			lastErr = err
			if ctxErr := ctx.Err(); ctxErr != nil {
				return ctxErr
			}
			//! Once a callback ran, the caller holds partial state; only the caller can decide to retry.
			//! A client error inside the stream is Kiro's verdict on the request; asking again gets the same.
			if emitted {
				return &afterOutputError{err}
			}
			if isUpstreamClientError(err) || isSuspensionError(err) || !isRetryableStreamError(err) {
				return err
			}

			hasSameEndpointRetry := streamAttempt < maxStreamAttemptsPerEndpoint
			if !hasSameEndpointRetry && try == tries {
				break endpointLoop
			}

			logger.Warnf("[KiroAPI] Endpoint %s stream failed before any output (attempt %d/%d): %v",
				epName, streamAttempt, maxStreamAttemptsPerEndpoint, err)
			if err := streamRetryWait(ctx, streamRetryBackoff); err != nil {
				return err
			}
			if !hasSameEndpointRetry {
				//! An error Kiro sent inside the stream (a throttle, say) is not the host's.
				nextTarget(isStreamIntegrityError(err) || isHostFailure(err))
				continue endpointLoop
			}
		}
	}

	var final error
	switch {
	case clientErr != nil && (quotaErr == nil || quotaErr.throttled):
		//! Any endpoint calling the request invalid means another account would reject it too.
		//! An endpoint that answered also shows the account is not throttled as a whole, so a
		//! throttle from another endpoint must not cool the account or move the request on.
		final = clientErr
	case quotaErr != nil:
		final = quotaErr
	case lastErr != nil:
		final = lastErr
	default:
		return fmt.Errorf("all endpoints failed")
	}
	if lastErr != nil && final != lastErr {
		//! The caller closes the last endpoint's attempt with final; that attempt keeps its own error.
		noteAttemptEndpointError(ctx, lastErr, final)
	}
	return final
}

func isRetryableStreamError(err error) bool {
	if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		return false
	}
	var netErr net.Error
	return !errors.As(err, &netErr) || !netErr.Timeout()
}

func accountEmailForLog(account *config.Account) string {
	if account == nil {
		return "<nil>"
	}
	return account.Email
}

func waitForStreamRetry(ctx context.Context, delay time.Duration) error {
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func parseEventStream(body io.Reader, callback *KiroStreamCallback) error {
	_, err := parseEventStreamTracked(body, callback)
	return err
}

func parseEventStreamTracked(body io.Reader, callback *KiroStreamCallback) (emitted bool, err error) {
	return consumeKiroEvents(eventStreamSource(body), callback)
}

// kiroStreamEvent is one upstream event in generateAssistantResponse's vocabulary: the
// event-stream :event-type ("assistantResponseEvent") and its JSON payload. The
// CreateResponse adapter (kiro_responses_stream.go) speaks the same vocabulary.
type kiroStreamEvent struct {
	Type  string
	Event map[string]interface{}
}

// kiroEventSource yields a stream's events in order. io.EOF ends the stream; any other
// error fails it.
type kiroEventSource func() (kiroStreamEvent, error)

// kiroToolUseDropEvent is an internal event, never sent by Kiro: it discards the pending
// tool call whose toolUseId it names without running it (an incomplete CreateResponse call).
const kiroToolUseDropEvent = "kiro:toolUseDrop"

// consumeKiroEvents runs a stream's events through the callbacks: answer text, reasoning,
// tool calls, metering, context usage and the stop reason, then the integrity check.
func consumeKiroEvents(source kiroEventSource, callback *KiroStreamCallback) (emitted bool, err error) {
	//! emitted reports whether an output callback ran; a failure before that is safe to retry.
	if callback == nil {
		callback = &KiroStreamCallback{}
	}

	var inputTokens, outputTokens int
	var cacheReadTokens, cacheWriteTokens int
	var totalCredits float64
	var contextUsagePercentages []float64
	var turn streamTurnSignals
	var refusal kiroRefusal
	pending := &pendingToolUses{}
	//! Only for classification: callers still receive raw text and split tags themselves.
	var inlineThinking thinkingTagSplitter
	markAnswer := func(text string) {
		if strings.TrimSpace(text) != "" {
			turn.sawContent = true
		}
	}
	markInlineThinking := func(string) { turn.sawInlineThinking = true }
	markup := newToolMarkupFilter(callback.markupTools)

	tracked := *callback
	originalOnToolUse := tracked.OnToolUse
	var emitAssistantText func(content string)
	tracked.OnToolUse = func(toolUse KiroToolUse) {
		turn.toolCount++
		emitAssistantText(markup.beforeToolUse())
		markup.markSeen(toolUse)
		if originalOnToolUse != nil {
			emitted = true
			originalOnToolUse(toolUse)
		}
	}
	if onToolInput := tracked.OnToolInput; onToolInput != nil {
		tracked.OnToolInput = func(input KiroToolInput) {
			if pending.open.Sent == len(input.Fragment) {
				emitAssistantText(markup.beforeToolUse())
			}
			emitted = true
			onToolInput(input)
		}
	}
	callback = &tracked
	emitAssistantText = func(content string) {
		if content == "" {
			return
		}
		inlineThinking.Push(content, markAnswer, markInlineThinking)
		if callback.OnText != nil {
			emitted = true
			callback.OnText(content, false)
		}
	}
	defer func() {
		//! Text held back as possible markup was already part of the answer; an error must not cut
		//! it out of what the client saw. Skipped before any output, where a retry regenerates it.
		if err != nil && emitted {
			emitAssistantText(markup.Abandon())
		}
	}()

	for {
		next, srcErr := pending.next(source)
		if srcErr == io.EOF {
			if pending.open == nil {
				break
			}
			//! What waited for the open call is read after it.
			if err := pending.endOpen(turn, callback); err != nil {
				return emitted, err
			}
			continue
		}
		if srcErr != nil {
			return emitted, srcErr
		}
		eventType, event := next.Type, next.Event
		if event == nil {
			event = map[string]interface{}{}
		}

		inputTokens, outputTokens = updateTokensFromEvent(event, inputTokens, outputTokens)
		cacheReadTokens, cacheWriteTokens = updateCacheTokensFromEvent(event, cacheReadTokens, cacheWriteTokens)
		if reason := eventStopReason(event); reason != "" {
			turn.stopReason = reason
		}
		if details, ok := eventRefusal(event); ok {
			//! A part that names no category must not lift the ban on asking another model.
			details.Category = cmp.Or(details.Category, refusal.Category)
			refusal = details
		}

		//! Kiro sends pure incremental deltas; de-duplicating them drops legitimately repeated text.
		switch eventType {
		case "assistantResponseEvent":
			if content, ok := event["content"].(string); ok && content != "" {
				emitAssistantText(markup.Push(content))
			}
		case "reasoningContentEvent":
			if text, ok := event["text"].(string); ok && text != "" {
				turn.sawReasoning = true
				if callback.OnText != nil {
					emitted = true
					callback.OnText(text, true)
				}
			}
			if reasoningEventExtras(event, callback, &turn) {
				emitted = true
			}
		case "toolUseEvent":
			if toolErr := handleToolUseEvent(event, pending, callback); toolErr != nil {
				return emitted, toolErr
			}
		case kiroToolUseDropEvent:
			if id := firstStringField(event, "toolUseId"); id != "" {
				pending.drop(id)
			}
		case "meteringEvent":
			turn.sawTrailer = true
			if usage, ok := event["usage"].(float64); ok {
				totalCredits += usage
			}
		case "contextUsageEvent":
			if pct, ok := event["contextUsagePercentage"].(float64); ok {
				contextUsagePercentages = append(contextUsagePercentages, pct)
			}
		}
	}

	//! Tools that never received a stop frame are flushed in arrival order.
	if err := pending.flushAll(turn, callback); err != nil {
		return emitted, err
	}
	if turn.toolCount > 0 {
		markup.dropDanglingOpener()
	}
	emitAssistantText(markup.Flush())
	markup.emitRescued(callback)
	inlineThinking.Flush(markAnswer, markInlineThinking)
	logger.Debugf("[KiroAPI] Stream end: content=%t reasoning=%t inlineThinking=%t tools=%d stopReason=%q trailer=%t",
		turn.sawContent, turn.sawReasoning, turn.sawInlineThinking, turn.toolCount, turn.stopReason, turn.sawTrailer)
	if err := classifyStreamIntegrity(turn, config.GetLenientStreamIntegrity()); err != nil {
		return emitted, err
	}
	if isRefusalStop(turn.stopReason) {
		//! With output already sent another account cannot take over, so it ends as a refusal.
		if err := refusal.restrictedModelError(); err != nil && !emitted {
			return false, err
		}
		if callback.OnRefusal != nil {
			callback.OnRefusal(refusal)
		}
	}
	if callback.OnStopReason != nil {
		callback.OnStopReason(turn.stopReason)
	}
	if callback.OnCredits != nil && totalCredits > 0 {
		callback.OnCredits(totalCredits)
	}
	if callback.OnContextUsage != nil {
		for _, percentage := range contextUsagePercentages {
			callback.OnContextUsage(percentage)
		}
	}
	if callback.OnCacheUsage != nil && cacheReadTokens+cacheWriteTokens > 0 {
		callback.OnCacheUsage(cacheReadTokens, cacheWriteTokens)
	}
	if callback.OnComplete != nil {
		callback.OnComplete(inputTokens, outputTokens)
	}
	return emitted, nil
}

// eventStreamSource decodes generateAssistantResponse's AWS event-stream frames. An error or
// exception frame fails the stream.
func eventStreamSource(body io.Reader) kiroEventSource {
	return func() (kiroStreamEvent, error) {
		//! Read directly from the stream so SSE chunks are not delayed by buffering.
		for {
			prelude := make([]byte, 12)
			_, readErr := io.ReadFull(body, prelude)
			if readErr == io.EOF {
				return kiroStreamEvent{}, io.EOF
			}
			if readErr != nil {
				return kiroStreamEvent{}, frameReadError(readErr)
			}

			totalLength := int(eventStreamUint32(prelude[0:4]))
			headersLength := int(eventStreamUint32(prelude[4:8]))
			if totalLength < 16 || totalLength > maxEventStreamMessageSize {
				return kiroStreamEvent{}, fmt.Errorf("%w: invalid frame length %d", errInvalidKiroEventStream, totalLength)
			}
			if headersLength > totalLength-16 {
				return kiroStreamEvent{}, fmt.Errorf("%w: invalid headers length %d", errInvalidKiroEventStream, headersLength)
			}
			if got, want := eventStreamUint32(prelude[8:12]), crc32.ChecksumIEEE(prelude[:8]); got != want {
				return kiroStreamEvent{}, fmt.Errorf("%w: prelude CRC mismatch", errInvalidKiroEventStream)
			}

			message := make([]byte, totalLength-len(prelude))
			if _, err := io.ReadFull(body, message); err != nil {
				return kiroStreamEvent{}, frameReadError(err)
			}
			if got, want := eventStreamUint32(message[len(message)-4:]), eventStreamChecksum(prelude, message[:len(message)-4]); got != want {
				return kiroStreamEvent{}, fmt.Errorf("%w: message CRC mismatch", errInvalidKiroEventStream)
			}

			headers, headerErr := parseEventStreamHeaders(message[:headersLength])
			if headerErr != nil {
				return kiroStreamEvent{}, fmt.Errorf("%w: %v", errInvalidKiroEventStream, headerErr)
			}
			eventType := headers[":event-type"]
			payloadBytes := message[headersLength : len(message)-4]
			event := make(map[string]interface{})
			if len(payloadBytes) > 0 {
				if err := json.Unmarshal(payloadBytes, &event); err != nil {
					//! Dropping an output frame would silently corrupt the answer; other frames are advisory.
					if isOutputEventType(eventType) {
						return kiroStreamEvent{}, fmt.Errorf("%w: decode %s payload: %v", errInvalidKiroEventStream, eventType, err)
					}
					logger.Debugf("[KiroAPI] Skipping undecodable %q frame: %v", eventType, err)
					continue
				}
			}

			if messageType := headers[":message-type"]; messageType == "error" || messageType == "exception" {
				return kiroStreamEvent{}, upstreamEventStreamError(messageType, headers, event)
			}
			return kiroStreamEvent{Type: eventType, Event: event}, nil
		}
	}
}

func frameReadError(err error) error {
	//! A stream cut inside a frame is a truncation, not an account fault; other read errors pass through.
	if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
		return fmt.Errorf("%w: %w", errUpstreamTruncatedResponse, io.ErrUnexpectedEOF)
	}
	return err
}

func isOutputEventType(eventType string) bool {
	switch eventType {
	case "assistantResponseEvent", "reasoningContentEvent", "toolUseEvent", "metadataEvent":
		return true
	}
	return false
}

func upstreamEventStreamError(messageType string, headers map[string]string, event map[string]interface{}) error {
	detail := firstStringField(event, "message", "Message")
	kind := headers[":exception-type"]
	if kind == "" {
		kind = headers[":error-code"]
	}
	//! Kept as JSON, so that the request log can read the reason too.
	if body, _ := json.Marshal(event); hasSuspendedReason(body) {
		return &suspendedError{message: fmt.Sprintf("%v: %s", errKiroEventStreamUpstream, body)}
	}
	switch {
	case kind != "" && detail != "":
		detail = kind + ": " + detail
	case kind != "":
		detail = kind
	case detail == "":
		detail = messageType
	}
	//! A ValidationException is about the request, not the account or the moment: every account
	//! and endpoint answers it the same, so it is a 400 (no retry, no account error), and an
	//! input over the context window reads as one (isContextOverflowError).
	if strings.EqualFold(kind, "ValidationException") {
		return &upstreamClientError{status: http.StatusBadRequest, message: detail}
	}
	return fmt.Errorf("%w: %s", errKiroEventStreamUpstream, detail)
}

func updateTokensFromEvent(event map[string]interface{}, currentInputTokens, currentOutputTokens int) (int, int) {
	candidates := []map[string]interface{}{event}
	collectUsageMaps(event, &candidates)

	inputTokens := currentInputTokens
	outputTokens := currentOutputTokens

	for _, usage := range candidates {
		if usage == nil {
			continue
		}

		if v, ok := readTokenNumber(usage,
			"outputTokens", "completionTokens", "totalOutputTokens",
			"output_tokens", "completion_tokens", "total_output_tokens",
		); ok {
			outputTokens = v
		}

		if v, ok := readTokenNumber(usage,
			"inputTokens", "promptTokens", "totalInputTokens",
			"input_tokens", "prompt_tokens", "total_input_tokens",
		); ok {
			inputTokens = v
			continue
		}

		uncached, _ := readTokenNumber(usage, "uncachedInputTokens", "uncached_input_tokens")
		cacheRead, _ := readTokenNumber(usage, "cacheReadInputTokens", "cache_read_input_tokens")
		cacheWrite, _ := readTokenNumber(usage, "cacheWriteInputTokens", "cache_write_input_tokens", "cacheCreationInputTokens", "cache_creation_input_tokens")
		if uncached+cacheRead+cacheWrite > 0 {
			inputTokens = uncached + cacheRead + cacheWrite
			continue
		}

		total, ok := readTokenNumber(usage, "totalTokens", "total_tokens")
		if ok && total > 0 {
			candidateOutput := outputTokens
			if v, vok := readTokenNumber(usage,
				"outputTokens", "completionTokens", "totalOutputTokens",
				"output_tokens", "completion_tokens", "total_output_tokens",
			); vok {
				candidateOutput = v
			}
			if total-candidateOutput > 0 {
				inputTokens = total - candidateOutput
			}
		}
	}

	return inputTokens, outputTokens
}

// updateCacheTokensFromEvent reads the cache counts that updateTokensFromEvent
// folds into the input total, so stats can report them separately.
func updateCacheTokensFromEvent(event map[string]interface{}, currentRead, currentWrite int) (int, int) {
	candidates := []map[string]interface{}{event}
	collectUsageMaps(event, &candidates)
	for _, usage := range candidates {
		if usage == nil {
			continue
		}
		if v, ok := readTokenNumber(usage, "cacheReadInputTokens", "cache_read_input_tokens"); ok {
			currentRead = v
		}
		if v, ok := readTokenNumber(usage, "cacheWriteInputTokens", "cache_write_input_tokens", "cacheCreationInputTokens", "cache_creation_input_tokens"); ok {
			currentWrite = v
		}
	}
	return currentRead, currentWrite
}

// upstreamContextWindows maps lowercase Kiro model IDs to the maxInputTokens
// ListAvailableModels reported for them.
var upstreamContextWindows sync.Map

func recordUpstreamContextWindows(models []ModelInfo) {
	for _, m := range models {
		if m.TokenLimits != nil && m.TokenLimits.MaxInputTokens > 0 {
			upstreamContextWindows.Store(strings.ToLower(m.ModelId), m.TokenLimits.MaxInputTokens)
		}
	}
}

// upstreamMaxOutputTokens maps lowercase Kiro model IDs to the maxOutputTokens
// ListAvailableModels reported for them.
var upstreamMaxOutputTokens sync.Map

// defaultMaxOutputTokens is a model's output maximum when Kiro has not
// reported one: 64K, what the current Claude Sonnet, Haiku and Opus allow.
const defaultMaxOutputTokens = 64000

func recordUpstreamMaxOutputTokens(models []ModelInfo) {
	for _, m := range models {
		if m.TokenLimits != nil && m.TokenLimits.MaxOutputTokens > 0 {
			upstreamMaxOutputTokens.Store(strings.ToLower(m.ModelId), m.TokenLimits.MaxOutputTokens)
		}
	}
}

// modelMaxOutputTokens is the most output the client's model name can write:
// the maxOutputTokens Kiro reported for the model it maps to, else
// defaultMaxOutputTokens.
func modelMaxOutputTokens(model string) int {
	if n, ok := upstreamMaxOutputTokens.Load(strings.ToLower(MapModel(model))); ok {
		return n.(int)
	}
	return defaultMaxOutputTokens
}

func getContextWindowSize(model string) int {
	//! contextUsagePercentage is measured against the window upstream reports, so that
	//! number wins over any name-based guess. Live: auto reports 1M, deepseek-3.2 164K.
	if window, ok := upstreamContextWindows.Load(strings.ToLower(model)); ok {
		return window.(int)
	}
	if window, ok := knownContextWindows[strings.ToLower(model)]; ok {
		return window
	}
	if isLargeContextModel(model) {
		return 1_000_000
	}
	return 200_000
}

// knownContextWindows is what Kiro reported live for its models from other makers, for the time
// before the first model listing arrives. Their version numbers say nothing about the window.
var knownContextWindows = map[string]int{
	"auto":             1_000_000,
	"grok-4.7":         500_000,
	"deepseek-3.2":     164_000,
	"qwen3-coder-next": 256_000,
}

var claudeVersionExtractor = regexp.MustCompile(`claude-(?:opus|sonnet|haiku|fable)-(\d+)(?:[.-](\d{1,2}))?(?:\D|$)`)

func isLargeContextModel(model string) bool {
	m := strings.ToLower(model)

	//! Minor is optional (claude-opus-5) and capped at two digits so date snapshots
	//! like claude-sonnet-4-20250514 read as 4.0, not minor 20250514.
	if match := claudeVersionExtractor.FindStringSubmatch(m); match != nil {
		major, errMaj := strconv.Atoi(match[1])
		if errMaj == nil {
			if major > 4 {
				return true
			}
			minor := 0
			if match[2] != "" {
				parsed, errMin := strconv.Atoi(match[2])
				if errMin != nil {
					return false
				}
				minor = parsed
			}
			return major == 4 && minor >= 6
		}
	}
	return false
}

func collectUsageMaps(v interface{}, out *[]map[string]interface{}) {
	switch t := v.(type) {
	case map[string]interface{}:
		for k, child := range t {
			lk := strings.ToLower(k)
			if lk == "usage" || lk == "tokenusage" || lk == "token_usage" {
				if m, ok := child.(map[string]interface{}); ok {
					*out = append(*out, m)
				}
			}
			collectUsageMaps(child, out)
		}
	case []interface{}:
		for _, child := range t {
			collectUsageMaps(child, out)
		}
	}
}

func readTokenNumber(m map[string]interface{}, keys ...string) (int, bool) {
	for _, k := range keys {
		v, ok := m[k]
		if !ok {
			continue
		}
		switch n := v.(type) {
		case float64:
			return int(n), true
		case int:
			return n, true
		case int64:
			return int(n), true
		case json.Number:
			if parsed, err := n.Int64(); err == nil {
				return int(parsed), true
			}
		case string:
			if parsed, err := strconv.Atoi(n); err == nil {
				return parsed, true
			}
			if parsed, err := strconv.ParseFloat(n, 64); err == nil {
				return int(parsed), true
			}
		}
	}
	return 0, false
}

type toolUseState struct {
	ToolUseID   string
	Name        string
	InputBuffer strings.Builder
	GeneratedID bool
	// Sent is how much of InputBuffer went out through OnToolInput.
	Sent int
	// Dropped marks a call that cannot be finished: upstream gave up on it after part of it
	// went out, or ended it with broken arguments.
	Dropped bool
}

type pendingToolUses struct {
	//! Keyed by toolUseId so interleaved parallel frames accumulate independently.
	//! order keeps arrival sequence: Go map iteration is random, tool call order is not.
	byID   map[string]*toolUseState
	order  []string
	lastID string

	// open is the call whose arguments are going out through OnToolInput, or one that ended
	// broken; waiting holds the events that must follow it, and lastWaiting the ID of the last
	// call among them.
	open        *toolUseState
	waiting     []kiroStreamEvent
	lastWaiting string
	// ended is set once the source has nothing more.
	ended bool
	// gaveUp is the last call upstream discarded before any of it went out.
	gaveUp *toolUseState
}

func (p *pendingToolUses) get(id string) *toolUseState {
	if p.byID == nil {
		return nil
	}
	return p.byID[id]
}

func (p *pendingToolUses) add(state *toolUseState) {
	if p.byID == nil {
		p.byID = make(map[string]*toolUseState)
	}
	p.byID[state.ToolUseID] = state
	p.order = append(p.order, state.ToolUseID)
	p.lastID = state.ToolUseID
}

func (p *pendingToolUses) rekey(state *toolUseState, newID string) {
	//! rekey swaps a generated id for the real upstream id and keeps the arrival position.
	oldID := state.ToolUseID
	delete(p.byID, oldID)
	for i, id := range p.order {
		if id == oldID {
			p.order[i] = newID
			break
		}
	}
	state.ToolUseID = newID
	state.GeneratedID = false
	p.byID[newID] = state
	if p.lastID == oldID {
		p.lastID = newID
	}
}

// drop discards a call upstream gave up on. An open one is settled at the stream's end, when
// the stop reason is known.
func (p *pendingToolUses) drop(id string) {
	if p.open != nil && p.open.ToolUseID == id {
		p.open.Dropped = true
		return
	}
	if state := p.get(id); state != nil {
		p.gaveUp = state
	}
	p.remove(id)
}

func (p *pendingToolUses) remove(id string) {
	if p.open != nil && p.open.ToolUseID == id {
		p.open = nil
	}
	delete(p.byID, id)
	for i, existing := range p.order {
		if existing == id {
			p.order = append(p.order[:i], p.order[i+1:]...)
			break
		}
	}
	if p.lastID == id {
		p.lastID = ""
	}
}

func (p *pendingToolUses) flushAll(turn streamTurnSignals, callback *KiroStreamCallback) error {
	//! flushAll stops at the first incomplete tool so the caller retries instead of running it without arguments.
	//! A turn that ended for a reason of its own (output cap, refusal) would end the same way
	//! again: its unfinished calls are left out, and the client gets that reason.
	endedEarly := isExplicitNonEndTurnStop(turn.stopReason)
	order := p.order
	byID := p.byID
	p.byID = nil
	p.order = nil
	p.lastID = ""
	for _, id := range order {
		state := byID[id]
		if endedEarly && strings.TrimSpace(state.InputBuffer.String()) == "" {
			//! No arguments came at all, and a call with {} is not the one the model meant.
			callback.cutTool(state)
			continue
		}
		if err := finishToolUse(state, callback); err != nil {
			if !endedEarly {
				return err
			}
			callback.cutTool(state)
		}
	}
	if endedEarly && p.gaveUp != nil {
		callback.cutTool(p.gaveUp)
	}
	return nil
}

func toolEventID(event map[string]interface{}) string {
	return firstStringField(event, "toolUseId", "toolUseID", "tool_use_id", "id")
}

func handleToolUseEvent(event map[string]interface{}, pending *pendingToolUses, callback *KiroStreamCallback) error {
	//! A fragment without toolUseId continues the most recently seen tool.
	toolUseID := toolEventID(event)
	name := firstStringField(event, "name", "toolName", "tool_name")
	isStop := firstBoolField(event, "stop", "isStop", "done")

	var state *toolUseState

	switch {
	case toolUseID != "":
		state = pending.get(toolUseID)
		if state == nil && pending.lastID != "" {
			//! The opening fragment may lack an id; adopt that synthetic entry so its JSON is not split in two.
			if prev := pending.get(pending.lastID); prev != nil && prev.GeneratedID && (name == "" || prev.Name == name) {
				pending.rekey(prev, toolUseID)
				state = prev
			}
		}
		if state == nil {
			if name == "" {
				return nil
			}
			state = &toolUseState{ToolUseID: toolUseID, Name: name}
			pending.add(state)
		} else {
			if name != "" && state.Name == "" {
				state.Name = name
			}
			pending.lastID = state.ToolUseID
		}
	case pending.lastID != "" && pending.get(pending.lastID) != nil:
		state = pending.get(pending.lastID)
		if name != "" && state.Name != name {
			//! A new name without an id closes the tool in flight instead of mixing arguments.
			if err := finishToolUse(state, callback); err != nil {
				return err
			}
			pending.remove(state.ToolUseID)
			state = &toolUseState{ToolUseID: "toolu_" + uuid.New().String(), Name: name, GeneratedID: true}
			pending.add(state)
		}
	case name != "":
		state = &toolUseState{ToolUseID: "toolu_" + uuid.New().String(), Name: name, GeneratedID: true}
		pending.add(state)
	default:
		return nil
	}

	if state.Dropped {
		return nil
	}
	if input, ok := event["input"].(string); ok {
		state.InputBuffer.WriteString(input)
	} else if inputObj, ok := event["input"].(map[string]interface{}); ok {
		if state.Sent > 0 {
			return fmt.Errorf("%w: %s: the arguments started over", errIncompleteKiroToolInput, state.Name)
		}
		data, _ := json.Marshal(inputObj)
		state.InputBuffer.Reset()
		state.InputBuffer.Write(data)
	}

	if !isStop || state == pending.open {
		pending.forwardInput(state, callback)
	}
	if isStop {
		if err := finishToolUse(state, callback); err != nil {
			//! The stop reason, still to come, says whether the answer's end cut the call. What
			//! follows waits for it, so a broken call can still be retried before any output.
			pending.open = state
			state.Dropped = true
			return nil
		}
		pending.remove(state.ToolUseID)
	}
	return nil
}

func finishToolUse(state *toolUseState, callback *KiroStreamCallback) error {
	//! Invalid argument JSON is an error: a write or shell tool must never run with {} input.
	if state == nil || state.Name == "" {
		return nil
	}
	if state.ToolUseID == "" {
		state.ToolUseID = "toolu_" + uuid.New().String()
	}
	var input map[string]interface{}
	if raw := strings.TrimSpace(state.InputBuffer.String()); raw != "" {
		if err := unmarshalExact([]byte(raw), &input); err != nil {
			return fmt.Errorf("%w: %s: %v", errIncompleteKiroToolInput, state.Name, err)
		}
	}
	if input == nil {
		input = make(map[string]interface{})
	}
	if callback == nil || callback.OnToolUse == nil {
		return nil
	}
	callback.OnToolUse(KiroToolUse{
		ToolUseID: state.ToolUseID,
		Name:      state.Name,
		Input:     input,
	})
	return nil
}

func firstStringField(m map[string]interface{}, keys ...string) string {
	for _, key := range keys {
		if v, ok := m[key].(string); ok && v != "" {
			return v
		}
	}
	return ""
}

func firstBoolField(m map[string]interface{}, keys ...string) bool {
	for _, key := range keys {
		if v, ok := m[key].(bool); ok {
			return v
		}
	}
	return false
}

func eventStreamUint32(data []byte) uint32 {
	return uint32(data[0])<<24 | uint32(data[1])<<16 | uint32(data[2])<<8 | uint32(data[3])
}

func eventStreamChecksum(prelude, message []byte) uint32 {
	//! The message CRC covers the prelude (including its CRC) and every byte up to the trailing checksum.
	checksum := crc32.Update(0, crc32.IEEETable, prelude)
	return crc32.Update(checksum, crc32.IEEETable, message)
}

func parseEventStreamHeaders(data []byte) (map[string]string, error) {
	//! Only string headers are kept; other value types are skipped by their fixed or prefixed length.
	headers := make(map[string]string)
	for offset := 0; offset < len(data); {
		nameLength := int(data[offset])
		offset++
		if nameLength == 0 || offset+nameLength >= len(data) {
			return nil, errors.New("malformed event header name")
		}
		name := string(data[offset : offset+nameLength])
		offset += nameLength
		valueType := data[offset]
		offset++

		valueLength := 0
		switch valueType {
		case 0, 1:
			continue
		case 2:
			valueLength = 1
		case 3:
			valueLength = 2
		case 4:
			valueLength = 4
		case 5, 8:
			valueLength = 8
		case 9:
			valueLength = 16
		case 6, 7:
			if offset+2 > len(data) {
				return nil, errors.New("malformed variable event header")
			}
			valueLength = int(data[offset])<<8 | int(data[offset+1])
			offset += 2
		default:
			return nil, fmt.Errorf("unsupported event header type %d", valueType)
		}
		if offset+valueLength > len(data) {
			return nil, errors.New("truncated event header value")
		}
		if valueType == 7 {
			headers[name] = string(data[offset : offset+valueLength])
		}
		offset += valueLength
	}
	return headers, nil
}
