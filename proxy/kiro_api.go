package proxy

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"kiro-proxy/auth"
	"kiro-proxy/config"
	"kiro-proxy/logger"
	"kiro-proxy/proxypool"
	"net/http"
	neturl "net/url"
	"strings"
	"sync"
	"time"
)

const (
	kiroRestAPIBase = "https://codewhisperer.us-east-1.amazonaws.com"

	//! Kiro IDE, kiro-cli and KiroCrew name this fixed profile for every AWS Builder ID sign-in.
	//! Builder ID owns no profile and ListAvailableProfiles answers it 403, yet clients >= 0.11.133 must name one.
	builderIDProfileArn = "arn:aws:codewhisperer:us-east-1:638616132270:profile/AAAACCCCXXXX"
	builderIDStartURL   = "https://view.awsapps.com/start"

	profileLookupFailureTTL = 10 * time.Minute
	maxProfilePages         = 20
	maxModelPages           = 20
	maxProfileResponseBytes = 1 << 20
	maxProfileErrorBytes    = 64 << 10
)

var profileArnResolutionCooldowns sync.Map

// inferredBuilderIDAccounts holds the IDs of accounts stored without a provider
// whose profile lookups answered the way Builder ID does. It lives in memory only.
var inferredBuilderIDAccounts sync.Map

func GetUsageLimits(account *config.Account) (*UsageLimitsResponse, error) {
	ensureRestProfileArn(account)
	var result UsageLimitsResponse
	if err := fetchUsageLimits(kiroRestAPIBase, account, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// fetchUsageLimits reads getUsageLimits into result. awsBase is the host it lives on at Amazon.
func fetchUsageLimits(awsBase string, account *config.Account, result any) error {
	awsURL := withProfileArnQuery(awsBase+"/getUsageLimits?origin=AI_EDITOR&resourceType=AGENTIC_REQUEST&isEmailRequired=true", account)
	return acrossDomains(context.Background(), kiroManagementService, awsURL, kiroRegionForProfile(account, ""), func(ctx context.Context, url string) error {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
		if err != nil {
			return err
		}
		setKiroHeaders(req, account)

		resp, err := accountClient(account, false).Do(req)
		if err != nil {
			return err
		}
		defer resp.Body.Close()

		if resp.StatusCode != http.StatusOK {
			body, _ := io.ReadAll(resp.Body)
			noteKiroVersionGate(string(body))
			return &kiroHTTPError{status: resp.StatusCode, body: string(body)}
		}
		if err := json.NewDecoder(resp.Body).Decode(result); err != nil {
			return fmt.Errorf("decode getUsageLimits: %w", err)
		}
		return nil
	})
}

// signedInUser reads whose access token this is, for a sign-in that is not stored yet.
func signedInUser(accessToken string) (email, userID string) {
	var result UsageLimitsResponse
	if err := fetchUsageLimits(kiroQAPIBase, &config.Account{AccessToken: accessToken}, &result); err != nil {
		logger.Warnf("[Account] Could not read who signed in: %s", proxypool.LogText(err))
		return "", ""
	}
	if result.UserInfo == nil {
		return "", ""
	}
	return result.UserInfo.Email, result.UserInfo.UserId
}

func ListAvailableModels(account *config.Account) ([]ModelInfo, error) {
	ensureRestProfileArn(account)
	//! Kiro IDE >= 0.12 asks the Amazon Q host for models; the CodeWhisperer host now
	//! returns a reduced catalog (no Claude) for those client versions.
	awsURL := withProfileArnQuery(kiroQAPIBase+"/ListAvailableModels?origin=AI_EDITOR&maxResults=50", account)
	var models []ModelInfo
	err := acrossDomains(context.Background(), kiroManagementService, awsURL, kiroRegionForProfile(account, ""), func(ctx context.Context, url string) error {
		var err error
		models, err = listAvailableModels(ctx, url, account)
		return err
	})
	if err != nil {
		return nil, err
	}
	//! Recorded here, not in the callers, so no listing path can skip it.
	recordUpstreamContextWindows(models)
	recordUpstreamMaxOutputTokens(models)
	return models, nil
}

// listAvailableModels reads every page of the model list at baseURL.
func listAvailableModels(ctx context.Context, baseURL string, account *config.Account) ([]ModelInfo, error) {
	client := accountClient(account, false)
	var models []ModelInfo
	nextToken := ""
	//! A page holds at most 50 models; follow nextToken (bounded) so a longer catalogue is not cut off.
	for page := 0; page < maxModelPages; page++ {
		url := baseURL
		if nextToken != "" {
			url += "&nextToken=" + neturl.QueryEscape(nextToken)
		}
		pageModels, token, err := listAvailableModelsPage(ctx, client, url, account)
		if err != nil {
			return nil, err
		}
		models = append(models, pageModels...)
		if nextToken = strings.TrimSpace(token); nextToken == "" {
			break
		}
	}
	return models, nil
}

func listAvailableModelsPage(ctx context.Context, client *http.Client, url string, account *config.Account) ([]ModelInfo, string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, "", err
	}

	setKiroHeaders(req, account)

	resp, err := client.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode != 200 {
		body, _ := io.ReadAll(resp.Body)
		noteKiroVersionGate(string(body))
		return nil, "", &kiroHTTPError{status: resp.StatusCode, body: string(body)}
	}

	var result struct {
		Models    []ModelInfo `json:"models"`
		NextToken string      `json:"nextToken"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return nil, "", err
	}
	return result.Models, result.NextToken, nil
}

func ResolveProfileArn(account *config.Account) (string, error) {
	return resolveProfileArnContext(context.Background(), account)
}

func resolveProfileArnContext(ctx context.Context, account *config.Account) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if account == nil {
		return "", fmt.Errorf("account is nil")
	}
	//! API keys have no IDE profile; a lookup would only fail and spam the log.
	if config.IsAPIKeyAccount(account) {
		return "", nil
	}
	if profileArn := requestProfileArn(account); profileArn != "" {
		return profileArn, nil
	}

	profileArn, lookupErr := resolveProfileArnAcrossRegions(ctx, account)
	if lookupErr == nil {
		cacheResolvedProfileArn(account, profileArn)
		return profileArn, nil
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	//! An import can leave out provider=BuilderId. Such a sign-in owns no profile, so every region answers 403;
	//! it gets the fixed profile like a labelled one, and the refresh below would only rotate its token.
	if maybeBuilderIDAccount(account) && profileLookupDeniedEverywhere(lookupErr) {
		inferredBuilderIDAccounts.Store(account.ID, struct{}{})
		logger.Infof("[ProfileArn] %s has no provider and no profile of its own; sending the fixed Builder ID profile", accountEmailForLog(account))
		return builderIDProfileArn, nil
	}

	//! AWS refresh responses can carry profileArn, so refresh stays the fallback. Entra refresh never does.
	//! A forced refresh rotates the refresh token and holds the account refresh lock, so it runs once per failure window, not per call.
	if account.RefreshToken != "" && !config.IsExternalIdpAccount(account) && claimProfileArnRefreshFallback(account) {
		var refreshedArn string
		var refreshErr error
		if storedAccount(account.ID) != nil {
			refreshErr = refreshStoredAccount(ctx, account, true)
			refreshedArn = account.ProfileArn
		} else {
			// Credential import probes an account before it is persisted.
			var accessToken, refreshToken string
			var expiresAt int64
			accessToken, refreshToken, expiresAt, refreshedArn, refreshErr = auth.RefreshTokenContext(ctx, account)
			if refreshErr == nil {
				account.AccessToken = accessToken
				if refreshToken != "" {
					account.RefreshToken = refreshToken
				}
				account.ExpiresAt = expiresAt
			}
		}
		if refreshErr == nil && refreshedArn != "" {
			cacheResolvedProfileArn(account, refreshedArn)
			return refreshedArn, nil
		}
		if ctx.Err() != nil {
			releaseProfileArnRefreshFallback(account)
		}
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	return "", fmt.Errorf("no available Kiro profile: %w", lookupErr)
}

func isBuilderIDAccount(account *config.Account) bool {
	if account == nil {
		return false
	}
	if strings.EqualFold(strings.TrimSpace(account.Provider), "BuilderId") {
		return true
	}
	if account.ID == "" || strings.TrimSpace(account.Provider) != "" {
		return false
	}
	_, inferred := inferredBuilderIDAccounts.Load(account.ID)
	return inferred
}

// maybeBuilderIDAccount reports whether a stored AWS sign-in without a provider
// could be Builder ID: IAM Identity Center logins keep their own start URL.
func maybeBuilderIDAccount(account *config.Account) bool {
	if account == nil || account.ID == "" || strings.TrimSpace(account.Provider) != "" {
		return false
	}
	if config.IsAPIKeyAccount(account) || config.IsExternalIdpAccount(account) || !strings.EqualFold(account.AuthMethod, "idc") {
		return false
	}
	startURL := strings.TrimRight(strings.TrimSpace(account.StartUrl), "/")
	return startURL == "" || strings.EqualFold(startURL, builderIDStartURL)
}

// profileLookupDeniedEverywhere reports whether every region refused the
// profile lookup with the 403 Builder ID gets: "not authorized to access this feature".
func profileLookupDeniedEverywhere(err error) bool {
	if err == nil {
		return false
	}
	errs := []error{err}
	if joined, ok := err.(interface{ Unwrap() []error }); ok {
		errs = joined.Unwrap()
	}
	if len(errs) == 0 {
		return false
	}
	for _, e := range errs {
		msg := strings.ToLower(e.Error())
		if !strings.Contains(msg, "http 403") || !strings.Contains(msg, "not authorized to access this feature") {
			return false
		}
	}
	return true
}

// requestProfileArn is the profile ARN a request for account names without a
// lookup: the stored ARN, else the fixed Builder ID profile. The fixed ARN is
// request-scoped and never stored, as Kiro does.
func requestProfileArn(account *config.Account) string {
	if account == nil || config.IsAPIKeyAccount(account) {
		return ""
	}
	if profileArn := strings.TrimSpace(account.ProfileArn); profileArn != "" {
		return profileArn
	}
	if isBuilderIDAccount(account) {
		return builderIDProfileArn
	}
	return ""
}

func cacheResolvedProfileArn(account *config.Account, profileArn string) {
	if err := config.UpdateAccountProfileArn(account.ID, profileArn); err != nil {
		logger.Warnf("[ProfileArn] Failed to cache profile ARN for %s: %v", account.Email, err)
	}
	account.ProfileArn = profileArn
}

func ensureRestProfileArn(account *config.Account) {
	//! REST calls worked without an ARN before, so a failed lookup degrades to that instead of failing the call.
	if account == nil || config.IsAPIKeyAccount(account) || requestProfileArn(account) != "" {
		return
	}
	if _, err := ResolveProfileArn(account); err != nil {
		logger.Warnf("[ProfileArn] Continuing REST request without profile ARN for %s: %v", accountEmailForLog(account), err)
	}
}

func profileArnCooldownKey(account *config.Account) string {
	if account == nil {
		return ""
	}
	provider := strings.TrimSpace(account.Provider)
	for _, id := range []string{account.ID, account.UserId, account.Email} {
		if id = strings.TrimSpace(id); id != "" {
			return provider + "\x00" + id
		}
	}
	return ""
}

func profileLookupFailureKey(account *config.Account, region string) string {
	if key := profileArnCooldownKey(account); key != "" {
		//! Another domain setting asks other hosts, so an old failure says nothing about it.
		return fmt.Sprintf("%s\x00lookup\x00%s\x00%s\x00%t", key, region, config.GetAPIDomain(), config.GetEndpointFallback())
	}
	return ""
}

func profileArnRefreshFallbackKey(account *config.Account) string {
	if key := profileArnCooldownKey(account); key != "" {
		return key + "\x00refresh"
	}
	return ""
}

type profileLookupFailure struct {
	until time.Time
	err   error
}

func rememberProfileLookupFailure(account *config.Account, region string, err error) {
	//! Without a negative cache a rejected lookup is re-probed in every region on every chat and REST call.
	if key := profileLookupFailureKey(account, region); key != "" {
		profileArnResolutionCooldowns.Store(key, profileLookupFailure{until: time.Now().Add(profileLookupFailureTTL), err: err})
	}
}

func cachedProfileLookupFailure(account *config.Account, region string) error {
	key := profileLookupFailureKey(account, region)
	if key == "" {
		return nil
	}
	value, ok := profileArnResolutionCooldowns.Load(key)
	if !ok {
		return nil
	}
	failure, ok := value.(profileLookupFailure)
	if !ok || time.Now().After(failure.until) {
		profileArnResolutionCooldowns.Delete(key)
		return nil
	}
	return failure.err
}

func claimProfileArnRefreshFallback(account *config.Account) bool {
	key := profileArnRefreshFallbackKey(account)
	if key == "" {
		return true
	}
	window := profileLookupFailureTTL
	now := time.Now()
	for {
		value, loaded := profileArnResolutionCooldowns.LoadOrStore(key, now.Add(window))
		if !loaded {
			return true
		}
		if until, ok := value.(time.Time); ok && now.Before(until) {
			return false
		}
		if profileArnResolutionCooldowns.CompareAndSwap(key, value, now.Add(window)) {
			return true
		}
	}
}

func releaseProfileArnRefreshFallback(account *config.Account) {
	if key := profileArnRefreshFallbackKey(account); key != "" {
		profileArnResolutionCooldowns.Delete(key)
	}
}

func resolveProfileArnAcrossRegions(ctx context.Context, account *config.Account) (string, error) {
	var probeErrors []error
	for _, region := range kiroProfileRegionCandidates(account) {
		if err := ctx.Err(); err != nil {
			return "", err
		}
		if cached := cachedProfileLookupFailure(account, region); cached != nil {
			probeErrors = append(probeErrors, fmt.Errorf("%s (cached): %w", region, cached))
			continue
		}
		profileArn, err := listAvailableProfilesWithRetry(ctx, account, region)
		if err == nil {
			return profileArn, nil
		}
		if ctx.Err() == nil && !isTransientProfileFetchError(err) {
			rememberProfileLookupFailure(account, region, err)
		}
		probeErrors = append(probeErrors, fmt.Errorf("%s: %w", region, err))
	}
	return "", errors.Join(probeErrors...)
}

func listAvailableProfilesWithRetry(ctx context.Context, account *config.Account, region string) (string, error) {
	profiles, err := listKiroProfilesWithRetry(ctx, account, region, true)
	if err != nil {
		return "", err
	}
	return profiles[0].ARN, nil
}

func listKiroProfilesWithRetry(ctx context.Context, account *config.Account, region string, firstOnly bool) ([]KiroProfile, error) {
	const maxAttempts = 3
	backoff := 200 * time.Millisecond

	var lastErr error
	for attempt := 1; attempt <= maxAttempts; attempt++ {
		profiles, err := listKiroProfiles(ctx, account, region, firstOnly)
		if err == nil {
			return profiles, nil
		}
		lastErr = err
		if !isTransientProfileFetchError(err) || attempt == maxAttempts {
			return nil, err
		}
		logger.Debugf("[ProfileArn] ListAvailableProfiles transient failure for %s in %s (attempt %d/%d): %v",
			account.Email, region, attempt, maxAttempts, err)
		if err := waitForStreamRetry(ctx, backoff); err != nil {
			return nil, err
		}
		backoff *= 2
	}
	return nil, lastErr
}

func isTransientProfileFetchError(err error) bool {
	if err == nil {
		return false
	}
	msg := err.Error()
	if strings.Contains(msg, "empty profile list") || strings.Contains(msg, "no valid Kiro profile ARN") {
		return false
	}
	if strings.HasPrefix(msg, "HTTP ") {
		return strings.HasPrefix(msg, "HTTP 5") || strings.HasPrefix(msg, "HTTP 429")
	}
	return true
}

// KiroProfile is one Kiro data-plane profile a credential may use.
type KiroProfile struct {
	ARN    string `json:"arn"`
	Name   string `json:"name,omitempty"`
	Region string `json:"region"`
}

func listAvailableProfiles(ctx context.Context, account *config.Account, region string) (string, error) {
	profiles, err := listKiroProfiles(ctx, account, region, true)
	if err != nil {
		return "", err
	}
	return profiles[0].ARN, nil
}

// listKiroProfiles returns the valid profiles in one region. firstOnly stops
// paging at the first one, which is all request-time resolution needs.
func listKiroProfiles(ctx context.Context, account *config.Account, region string, firstOnly bool) ([]KiroProfile, error) {
	var profiles []KiroProfile
	err := acrossDomains(ctx, kiroManagementService, kiroRestAPIBase+"/ListAvailableProfiles", region, func(ctx context.Context, url string) error {
		var err error
		profiles, err = listKiroProfilesAt(ctx, url, account, firstOnly)
		return err
	})
	return profiles, err
}

func listKiroProfilesAt(ctx context.Context, endpoint string, account *config.Account, firstOnly bool) ([]KiroProfile, error) {
	client := accountClient(account, false)

	var profiles []KiroProfile
	seen := make(map[string]bool)
	invalidCount := 0
	nextToken := ""
	//! Pages are bounded so a misbehaving upstream cannot loop forever.
	for page := 0; page < maxProfilePages; page++ {
		//! Upstream rejects maxResults with HTTP 400 REQUEST_BODY_INVALID; only nextToken is sent.
		requestBody := map[string]interface{}{}
		if nextToken != "" {
			requestBody["nextToken"] = nextToken
		}
		payload, _ := json.Marshal(requestBody)
		req, err := http.NewRequestWithContext(ctx, "POST", endpoint, strings.NewReader(string(payload)))
		if err != nil {
			return nil, err
		}
		setKiroHeaders(req, account)
		req.Header.Set("Content-Type", "application/json")

		resp, err := client.Do(req)
		if err != nil {
			return nil, err
		}
		if resp.StatusCode != http.StatusOK {
			body, _ := io.ReadAll(io.LimitReader(resp.Body, maxProfileErrorBytes))
			resp.Body.Close()
			noteKiroVersionGate(string(body))
			return nil, &kiroHTTPError{status: resp.StatusCode, body: string(body)}
		}
		body, err := io.ReadAll(io.LimitReader(resp.Body, maxProfileResponseBytes+1))
		resp.Body.Close()
		if err != nil {
			return nil, err
		}
		if len(body) > maxProfileResponseBytes {
			return nil, fmt.Errorf("profile response exceeds %d bytes", maxProfileResponseBytes)
		}

		var result struct {
			Profiles []struct {
				Arn  string `json:"arn"`
				Name string `json:"profileName"`
			} `json:"profiles"`
			NextToken string `json:"nextToken"`
		}
		if err := json.Unmarshal(body, &result); err != nil {
			return nil, err
		}
		for _, profile := range result.Profiles {
			profileArn, profileRegion, ok := parseKiroProfileArn(profile.Arn)
			if !ok {
				invalidCount++
				continue
			}
			if seen[profileArn] {
				continue
			}
			seen[profileArn] = true
			profiles = append(profiles, KiroProfile{ARN: profileArn, Name: strings.TrimSpace(profile.Name), Region: profileRegion})
			if firstOnly {
				return profiles, nil
			}
		}
		if nextToken = strings.TrimSpace(result.NextToken); nextToken == "" {
			break
		}
	}
	if len(profiles) > 0 {
		return profiles, nil
	}
	if invalidCount > 0 {
		return nil, fmt.Errorf("profile response contained no valid Kiro profile ARN")
	}
	return nil, fmt.Errorf("empty profile list")
}

// DiscoverKiroProfiles lists every profile across the candidate data-plane
// regions, de-duplicated by ARN. A failed region does not hide profiles found
// in another; only when no region yields one are the failures returned.
func DiscoverKiroProfiles(ctx context.Context, account *config.Account) ([]KiroProfile, error) {
	if account == nil {
		return nil, fmt.Errorf("account is nil")
	}
	//! Builder ID has exactly one profile, the fixed one, and ListAvailableProfiles answers it 403.
	if isBuilderIDAccount(account) {
		return []KiroProfile{{ARN: builderIDProfileArn, Name: "AWS Builder ID", Region: defaultKiroRegion}}, nil
	}
	var profiles []KiroProfile
	seen := make(map[string]bool)
	var probeErrors []error
	for _, region := range kiroProfileRegionCandidates(account) {
		found, err := listKiroProfilesWithRetry(ctx, account, region, false)
		if err != nil {
			if ctxErr := ctx.Err(); ctxErr != nil {
				return nil, ctxErr
			}
			probeErrors = append(probeErrors, fmt.Errorf("%s: %w", region, err))
			continue
		}
		for _, profile := range found {
			if !seen[profile.ARN] {
				seen[profile.ARN] = true
				profiles = append(profiles, profile)
			}
		}
	}
	if len(profiles) > 0 {
		return profiles, nil
	}
	if len(probeErrors) > 0 {
		return nil, errors.Join(probeErrors...)
	}
	return nil, errNoKiroProfile
}

// errNoKiroProfile is a profile list that Kiro answered with no profile.
var errNoKiroProfile = errors.New("no available Kiro profile")

func withProfileArnQuery(rawURL string, account *config.Account) string {
	if account == nil {
		return rawURL
	}
	profileArn := requestProfileArn(account)
	if profileArn == "" {
		return rawURL
	}
	return rawURL + "&profileArn=" + neturl.QueryEscape(profileArn)
}

func setKiroHeaders(req *http.Request, account *config.Account) {
	host := ""
	if req.URL != nil {
		host = req.URL.Host
	}
	headerValues := buildRuntimeHeaderValues(account, host)

	req.Header.Set("Accept", "application/json")
	applyKiroBaseHeaders(req, account, headerValues)
}

func RefreshAccountInfo(account *config.Account) (*config.AccountInfo, error) {
	return refreshAccountInfo(account, true)
}
func refreshAccountInfo(account *config.Account, markFailure bool) (*config.AccountInfo, error) {
	info := &config.AccountInfo{
		LastRefresh: time.Now().Unix(),
	}

	usage, err := GetUsageLimits(account)
	if err != nil {
		var transportErr *neturl.Error
		if errors.As(err, &transportErr) {
			//! No HTTP answer came back (dead proxy, pool with no healthy proxy, DNS), so nothing
			//! proves the token bad; the error text also repeats the URL, whose profile ARN digits
			//! can hold "401" or "403".
			logger.Warnf("[RefreshAccountInfo] %s could not reach Kiro; not disabling it: %v", account.Email, err)
		} else if isSuspensionError(err) {

			logger.Warnf("[RefreshAccountInfo] Account %s is temporarily suspended: %v", account.Email, err)

			if markFailure {
				if _, updateErr := banAccount(account.ID, "BANNED", banReasonSuspended); updateErr != nil {
					logger.Errorf("[RefreshAccountInfo] Failed to update account ban status: %v", updateErr)
				}
			}

			return nil, fmt.Errorf("account suspended: %w", err)
		} else if regionOverrideMismatch(account) {
			//! Same rule as handleAccountFailure: under a mismatched region override the error proves nothing.
			logger.Warnf("[RefreshAccountInfo] %s failed under a region override that does not match it; not disabling it: %v", account.Email, err)
		} else if isAuthError(err) {

			logger.Warnf("[RefreshAccountInfo] Authentication error for %s: %v", account.Email, err)

			if markFailure {
				if _, updateErr := banAccount(account.ID, "BANNED", banReasonAuthFailed); updateErr != nil {
					logger.Errorf("[RefreshAccountInfo] Failed to update account ban status: %v", updateErr)
				}
			}
		}

		return nil, fmt.Errorf("GetUsageLimits: %w", err)
	}

	if account.BanStatus != "" && account.BanStatus != "ACTIVE" {
		if cleared, updateErr := clearAccountBan(account.ID); updateErr != nil {
			logger.Errorf("[RefreshAccountInfo] Failed to clear account ban status: %v", updateErr)
		} else if cleared {
			logger.Infof("[RefreshAccountInfo] Account %s is now active, cleared its ban status", account.Email)
		}
	}

	if usage.UserInfo != nil {
		info.Email = usage.UserInfo.Email
		info.UserId = usage.UserInfo.UserId
	}

	if usage.SubscriptionInfo != nil {

		//! The plan enum (Q_DEVELOPER_STANDALONE_PRO_MAX) is in `type`; the title is for display.
		plan := usage.SubscriptionInfo.Type
		if plan == "" {
			plan = usage.SubscriptionInfo.SubscriptionTitle
		}
		info.SubscriptionType = parseSubscriptionType(plan)
		info.SubscriptionTitle = usage.SubscriptionInfo.SubscriptionTitle
		logger.Debugf("[RefreshAccountInfo] Subscription: type=%s, title=%s, parsed=%s",
			usage.SubscriptionInfo.Type,
			usage.SubscriptionInfo.SubscriptionTitle,
			info.SubscriptionType)
	}

	if breakdown := creditUsageBreakdown(usage.UsageBreakdownList); breakdown != nil {
		info.UsageCurrent = breakdown.CurrentUsageValue()
		info.UsageLimit = breakdown.UsageLimitValue()
		//! Gifted credits (holiday, trial) arrive in bonuses, not the plan quota.
		//! The accounts page and the rotation check both read UsageCurrent/UsageLimit,
		//! so a full plan looked spent while those gifts were still left.
		includeBonusCredits(info, breakdown.Bonuses, time.Now())
		if info.UsageLimit > 0 {
			info.UsagePercent = info.UsageCurrent / info.UsageLimit
		}
	}

	if usage.NextDateReset != "" {
		if ts, err := usage.NextDateReset.Int64(); err == nil && ts > 0 {
			info.NextResetDate = time.Unix(ts, 0).Format("2006-01-02")
			info.NextResetAt = ts
		} else if f, err := usage.NextDateReset.Float64(); err == nil && f > 0 {
			info.NextResetDate = time.Unix(int64(f), 0).Format("2006-01-02")
			info.NextResetAt = int64(f)
		}
	}

	if breakdown := creditUsageBreakdown(usage.UsageBreakdownList); breakdown != nil {
		if breakdown.FreeTrialInfo != nil {
			info.TrialUsageCurrent = breakdown.FreeTrialInfo.CurrentUsageValue()
			info.TrialUsageLimit = breakdown.FreeTrialInfo.UsageLimitValue()
			if info.TrialUsageLimit > 0 {
				info.TrialUsagePercent = info.TrialUsageCurrent / info.TrialUsageLimit
			}
			info.TrialStatus = breakdown.FreeTrialInfo.FreeTrialStatus

			if breakdown.FreeTrialInfo.FreeTrialExpiry != "" {
				if ts, err := breakdown.FreeTrialInfo.FreeTrialExpiry.Int64(); err == nil && ts > 0 {
					info.TrialExpiresAt = ts
				} else if f, err := breakdown.FreeTrialInfo.FreeTrialExpiry.Float64(); err == nil && f > 0 {
					info.TrialExpiresAt = int64(f)
				}
			}
		}
	}

	return info, nil
}

func creditUsageBreakdown(breakdowns []UsageBreakdown) *UsageBreakdown {
	for i := range breakdowns {
		if strings.EqualFold(breakdowns[i].ResourceType, "CREDIT") {
			return &breakdowns[i]
		}
	}
	if len(breakdowns) == 0 {
		return nil
	}
	return &breakdowns[0]
}

// subscriptionSpelling turns a plan title into the spelling of its type: "KIRO PRO+" reads
// as KIRO_PRO_PLUS and "KIRO PRO MAX" as KIRO_PRO_MAX.
var subscriptionSpelling = strings.NewReplacer("+", "_PLUS", " ", "_", "-", "_")

// parseSubscriptionType reads a plan type (Q_DEVELOPER_STANDALONE_PRO_MAX) or title (KIRO PRO MAX)
// as FREE, PRO, PRO_PLUS, PRO_MAX or POWER.
func parseSubscriptionType(raw string) string {
	plan := subscriptionSpelling.Replace(strings.ToUpper(raw))
	switch {
	case strings.Contains(plan, "PRO_PLUS") || strings.Contains(plan, "PROPLUS"):
		return "PRO_PLUS"
	case strings.Contains(plan, "PRO_MAX") || strings.Contains(plan, "PROMAX"):
		return "PRO_MAX"
	case strings.Contains(plan, "POWER"):
		return "POWER"
	case strings.Contains(plan, "PRO"):
		return "PRO"
	}
	return "FREE"
}

type UsageLimitsResponse struct {
	UsageBreakdownList []UsageBreakdown  `json:"usageBreakdownList"`
	NextDateReset      json.Number       `json:"nextDateReset"`
	SubscriptionInfo   *SubscriptionInfo `json:"subscriptionInfo"`
	UserInfo           *UserInfo         `json:"userInfo"`
}

type UsageBreakdown struct {
	ResourceType              string         `json:"resourceType"`
	CurrentUsage              float64        `json:"currentUsage"`
	CurrentUsageWithPrecision *float64       `json:"currentUsageWithPrecision,omitempty"`
	UsageLimit                float64        `json:"usageLimit"`
	UsageLimitWithPrecision   *float64       `json:"usageLimitWithPrecision,omitempty"`
	Currency                  string         `json:"currency"`
	Unit                      string         `json:"unit"`
	OverageRate               float64        `json:"overageRate"`
	FreeTrialInfo             *FreeTrialInfo `json:"freeTrialInfo"`
	Bonuses                   []BonusInfo    `json:"bonuses"`
}

func (b UsageBreakdown) CurrentUsageValue() float64 {
	if b.CurrentUsageWithPrecision != nil {
		return *b.CurrentUsageWithPrecision
	}
	return b.CurrentUsage
}

func (b UsageBreakdown) UsageLimitValue() float64 {
	if b.UsageLimitWithPrecision != nil {
		return *b.UsageLimitWithPrecision
	}
	return b.UsageLimit
}

type FreeTrialInfo struct {
	CurrentUsage              float64     `json:"currentUsage"`
	CurrentUsageWithPrecision *float64    `json:"currentUsageWithPrecision,omitempty"`
	UsageLimit                float64     `json:"usageLimit"`
	UsageLimitWithPrecision   *float64    `json:"usageLimitWithPrecision,omitempty"`
	FreeTrialStatus           string      `json:"freeTrialStatus"`
	FreeTrialExpiry           json.Number `json:"freeTrialExpiry"`
}

func (f FreeTrialInfo) CurrentUsageValue() float64 {
	if f.CurrentUsageWithPrecision != nil {
		return *f.CurrentUsageWithPrecision
	}
	return f.CurrentUsage
}

func (f FreeTrialInfo) UsageLimitValue() float64 {
	if f.UsageLimitWithPrecision != nil {
		return *f.UsageLimitWithPrecision
	}
	return f.UsageLimit
}

type BonusInfo struct {
	BonusCode                 string      `json:"bonusCode"`
	DisplayName               string      `json:"displayName"`
	CurrentUsage              float64     `json:"currentUsage"`
	CurrentUsageWithPrecision *float64    `json:"currentUsageWithPrecision,omitempty"`
	UsageLimit                float64     `json:"usageLimit"`
	UsageLimitWithPrecision   *float64    `json:"usageLimitWithPrecision,omitempty"`
	ExpiresAt                 json.Number `json:"expiresAt"`
	Status                    string      `json:"status"`
}

func (b BonusInfo) CurrentUsageValue() float64 {
	if b.CurrentUsageWithPrecision != nil {
		return *b.CurrentUsageWithPrecision
	}
	return b.CurrentUsage
}

func (b BonusInfo) UsageLimitValue() float64 {
	if b.UsageLimitWithPrecision != nil {
		return *b.UsageLimitWithPrecision
	}
	return b.UsageLimit
}

// includeBonusCredits adds gifted credits that can still be spent. An expired,
// disabled or empty bonus is left out. A used-up bonus still counts, so the
// ratio stays plan-plus-gifts instead of hiding a bucket.
func includeBonusCredits(info *config.AccountInfo, bonuses []BonusInfo, now time.Time) {
	for _, bonus := range bonuses {
		if !bonusCounts(bonus, now) {
			continue
		}
		info.UsageCurrent += bonus.CurrentUsageValue()
		info.UsageLimit += bonus.UsageLimitValue()
	}
}

func bonusCounts(bonus BonusInfo, now time.Time) bool {
	switch strings.ToUpper(strings.TrimSpace(bonus.Status)) {
	case "EXPIRED", "DEPLETED", "DISABLED", "INACTIVE", "EXHAUSTED":
		return false
	}
	if bonus.UsageLimitValue() <= 0 {
		return false
	}
	if expiry := bonusExpiryUnix(bonus.ExpiresAt); expiry > 0 && now.Unix() >= expiry {
		return false
	}
	return true
}

func bonusExpiryUnix(raw json.Number) int64 {
	if raw == "" {
		return 0
	}
	if ts, err := raw.Int64(); err == nil {
		return unixSeconds(ts)
	}
	f, err := raw.Float64()
	if err != nil || f <= 0 {
		return 0
	}
	return unixSeconds(int64(f))
}

func unixSeconds(ts int64) int64 {
	if ts > 1_000_000_000_000 {
		return ts / 1000
	}
	return ts
}

type SubscriptionInfo struct {
	SubscriptionTitle string `json:"subscriptionTitle"`
	Type              string `json:"type"`
	Status            string `json:"status"`
	UpgradeCapability string `json:"upgradeCapability"`
}

type UserInfo struct {
	Email  string `json:"email"`
	UserId string `json:"userId"`
}

type ModelInfo struct {
	ModelId                            string                 `json:"modelId"`
	ModelName                          string                 `json:"modelName"`
	Description                        string                 `json:"description"`
	InputTypes                         []string               `json:"supportedInputTypes"`
	RateMultiplier                     float64                `json:"rateMultiplier"`
	AdditionalModelRequestFieldsSchema map[string]interface{} `json:"additionalModelRequestFieldsSchema,omitempty"`
	TokenLimits                        *struct {
		MaxInputTokens  int `json:"maxInputTokens"`
		MaxOutputTokens int `json:"maxOutputTokens"`
	} `json:"tokenLimits"`
}
