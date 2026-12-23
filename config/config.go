package config

import (
	"crypto/rand"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"kiro-proxy/db"
	"kiro-proxy/logger"
)

func GenerateMachineId() string {
	bytes := make([]byte, 16)
	rand.Read(bytes)
	bytes[6] = (bytes[6] & 0x0f) | 0x40
	bytes[8] = (bytes[8] & 0x3f) | 0x80
	return fmt.Sprintf("%08x-%04x-%04x-%04x-%012x",
		bytes[0:4], bytes[4:6], bytes[6:8], bytes[8:10], bytes[10:16])
}

type Account struct {
	ID       string `json:"id"`
	Email    string `json:"email,omitempty"`
	UserId   string `json:"userId,omitempty"`
	Nickname string `json:"nickname,omitempty"`
	//! Operator metadata: only EditAccountMetadata writes it, so stale snapshots cannot wipe it.
	Notes string   `json:"notes,omitempty"`
	Tags  []string `json:"tags,omitempty"`

	AccessToken  string `json:"accessToken"`
	RefreshToken string `json:"refreshToken"`
	//! KiroApiKey (ksk_...) is a headless credential: used as the Bearer token directly, never OAuth-refreshed.
	KiroApiKey   string `json:"kiroApiKey,omitempty"`
	ClientID     string `json:"clientId,omitempty"`
	ClientSecret string `json:"clientSecret,omitempty"`
	AuthMethod   string `json:"authMethod"`
	Provider     string `json:"provider,omitempty"`
	Region       string `json:"region"`
	StartUrl     string `json:"startUrl,omitempty"`
	ExpiresAt    int64  `json:"expiresAt,omitempty"`
	MachineId    string `json:"machineId,omitempty"`
	ProfileArn   string `json:"profileArn,omitempty"`
	//! A pinned ARN is an operator choice; discovery and refresh responses must not move the account back.
	ProfileArnPinned bool `json:"profileArnPinned,omitempty"`

	//! Microsoft Enterprise SSO (AuthMethod "external_idp") refreshes against the tenant's Entra token endpoint, not AWS OIDC.
	TokenEndpoint string `json:"tokenEndpoint,omitempty"`
	IssuerURL     string `json:"issuerUrl,omitempty"`
	Scopes        string `json:"scopes,omitempty"`

	ProxyURL string `json:"proxyURL,omitempty"`

	Weight int `json:"weight,omitempty"`
	//! Priority orders accounts in the priority routing mode: 0..999, higher first, ties in list order.
	//! Configs saved when lower went first are turned around once (priority_order.go).
	Priority int `json:"priority,omitempty"`
	// CreditLimit is the admin's cap on the plan credits used in one quota period; 0 is no cap.
	// An account past it leaves rotation until its credits reset or the cap changes.
	CreditLimit float64 `json:"creditLimit,omitempty"`

	OverageStatus     string  `json:"overageStatus,omitempty"`
	OverageCapability string  `json:"overageCapability,omitempty"`
	OverageCap        float64 `json:"overageCap,omitempty"`
	OverageRate       float64 `json:"overageRate,omitempty"`
	CurrentOverages   float64 `json:"currentOverages,omitempty"`
	OverageCheckedAt  int64   `json:"overageCheckedAt,omitempty"`

	Enabled      bool   `json:"enabled"`
	Silent       bool   `json:"silent,omitempty"`
	SilentReason string `json:"silentReason,omitempty"`
	SilentTime   int64  `json:"silentTime,omitempty"`
	BanStatus    string `json:"banStatus,omitempty"`
	BanReason    string `json:"banReason,omitempty"`
	BanTime      int64  `json:"banTime,omitempty"`

	SubscriptionType  string `json:"subscriptionType,omitempty"`
	SubscriptionTitle string `json:"subscriptionTitle,omitempty"`
	DaysRemaining     int    `json:"daysRemaining,omitempty"`

	UsageCurrent  float64 `json:"usageCurrent,omitempty"`
	UsageLimit    float64 `json:"usageLimit,omitempty"`
	UsagePercent  float64 `json:"usagePercent,omitempty"`
	NextResetDate string  `json:"nextResetDate,omitempty"`
	// NextResetAt is the exact moment the credits reset (unix s), when Kiro gave one.
	NextResetAt int64 `json:"nextResetAt,omitempty"`
	LastRefresh int64 `json:"lastRefresh,omitempty"`

	TrialUsageCurrent float64 `json:"trialUsageCurrent,omitempty"`
	TrialUsageLimit   float64 `json:"trialUsageLimit,omitempty"`
	TrialUsagePercent float64 `json:"trialUsagePercent,omitempty"`
	TrialStatus       string  `json:"trialStatus,omitempty"`
	TrialExpiresAt    int64   `json:"trialExpiresAt,omitempty"`

	RequestCount int     `json:"requestCount,omitempty"`
	ErrorCount   int     `json:"errorCount,omitempty"`
	LastUsed     int64   `json:"lastUsed,omitempty"`
	TotalTokens  int     `json:"totalTokens,omitempty"`
	TotalCredits float64 `json:"totalCredits,omitempty"`
}

type PromptFilterRule struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Type    string `json:"type"`
	Match   string `json:"match"`
	Replace string `json:"replace,omitempty"`
	Enabled bool   `json:"enabled"`
}

type ModelMappingRule struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

type ApiKeyEntry struct {
	ID         string `json:"id"`
	Name       string `json:"name,omitempty"`
	Key        string `json:"key"`
	Enabled    bool   `json:"enabled"`
	CreatedAt  int64  `json:"createdAt"`
	LastUsedAt int64  `json:"lastUsedAt,omitempty"`

	TokenLimit  int64   `json:"tokenLimit,omitempty"`
	CreditLimit float64 `json:"creditLimit,omitempty"`

	TokensUsed    int64   `json:"tokensUsed,omitempty"`
	CreditsUsed   float64 `json:"creditsUsed,omitempty"`
	RequestsCount int64   `json:"requestsCount,omitempty"`

	// AccountIDs limits the key to these accounts; empty means every account.
	AccountIDs []string `json:"accountIds,omitempty"`
	// CallLimit caps SuccessfulCalls; 0 means unlimited.
	CallLimit       int64 `json:"callLimit,omitempty"`
	SuccessfulCalls int64 `json:"successfulCalls,omitempty"`

	// AccountTags adds every account carrying one of these tags to AccountIDs;
	// both empty means every account.
	AccountTags []string `json:"accountTags,omitempty"`
	// AllowedModels limits the key to these models, matched against the model
	// a request resolves to (thinking suffix and model mappings applied); empty
	// means every model.
	AllowedModels []string `json:"allowedModels,omitempty"`
	// RPMLimit caps the requests the key may start per minute; 0 means unlimited.
	RPMLimit int `json:"rpmLimit,omitempty"`
	// ExpiresAt is when the key stops working, unix seconds; 0 means never.
	ExpiresAt int64 `json:"expiresAt,omitempty"`
	// RoutingMode is the routing mode the key's requests pick accounts with;
	// "" follows the global routing mode.
	RoutingMode string `json:"routingMode,omitempty"`
}

type Config struct {
	Password      string        `json:"password"`
	Port          int           `json:"port"`
	Host          string        `json:"host"`
	RequireApiKey bool          `json:"requireApiKey"`
	ApiKeys       []ApiKeyEntry `json:"apiKeys,omitempty"`
	KiroVersion   string        `json:"kiroVersion,omitempty"`
	SystemVersion string        `json:"systemVersion,omitempty"`
	NodeVersion   string        `json:"nodeVersion,omitempty"`
	Accounts      []Account     `json:"accounts"`

	ThinkingSuffix       string `json:"thinkingSuffix,omitempty"`
	OpenAIThinkingFormat string `json:"openaiThinkingFormat,omitempty"`
	ClaudeThinkingFormat string `json:"claudeThinkingFormat,omitempty"`

	PreferredEndpoint string `json:"preferredEndpoint,omitempty"`

	// EndpointFallback lets a request try the other endpoints and the other API domain; nil means on.
	EndpointFallback *bool `json:"endpointFallback,omitempty"`

	// ChatAPI picks Kiro's chat API; see chat_api.go. Empty means ChatAPIAuto.
	ChatAPI string `json:"chatApi,omitempty"`

	// Upstream host family and region overrides; see upstream.go.
	APIDomain  string `json:"apiDomain,omitempty"`
	AuthRegion string `json:"authRegion,omitempty"`
	APIRegion  string `json:"apiRegion,omitempty"`

	AllowOverUsage bool `json:"allowOverUsage,omitempty"`

	LenientStreamIntegrity bool `json:"lenientStreamIntegrity,omitempty"`

	// StopRepetition ends a reply that only repeats itself (proxy/repeat_breaker.go).
	StopRepetition bool `json:"stopRepetition,omitempty"`

	SessionAffinity *bool `json:"sessionAffinity,omitempty"`

	RoutingMode string `json:"routingMode,omitempty"`
	// PriorityHigherFirst records that Account.Priority means higher first. A config
	// without it was saved when lower went first; migratePriorityOrder turns it around once.
	PriorityHigherFirst bool `json:"priorityHigherFirst,omitempty"`

	AccountRPMLimit int `json:"accountRpmLimit,omitempty"`

	SelfHeal            *bool `json:"selfHeal,omitempty"`
	SelfHealIntervalSec int   `json:"selfHealIntervalSec,omitempty"`
	SelfHealMaxRounds   *int  `json:"selfHealMaxRounds,omitempty"`

	StructuredToolHistory *bool `json:"structuredToolHistory,omitempty"`

	ImageResize             *bool `json:"imageResize,omitempty"`
	ImageResizeMaxDimension int   `json:"imageResizeMaxDimension,omitempty"`
	ImageResizeMaxKB        int   `json:"imageResizeMaxKB,omitempty"`

	FirstRunPasswordPending bool `json:"firstRunPasswordPending,omitempty"`

	// Admin two-factor sign-in (admin_totp.go). The secret is stored like the
	// password; recovery codes only as SHA-256 hashes.
	AdminTOTPSecret    string   `json:"adminTotpSecret,omitempty"`
	AdminTOTPRecovery  []string `json:"adminTotpRecovery,omitempty"`
	AdminTOTPEnabledAt int64    `json:"adminTotpEnabledAt,omitempty"`

	ProxyURL string `json:"proxyURL,omitempty"`

	// Outbound proxy pool (config/proxy_pool.go): proxies accounts without a proxy of their own are spread over.
	ProxyPool                 []PoolProxy `json:"proxyPool,omitempty"`
	ProxyPoolMode             string      `json:"proxyPoolMode,omitempty"`
	ProxyDirectFallback       bool        `json:"proxyDirectFallback,omitempty"`
	ProxyPoolCheckIntervalMin *int        `json:"proxyPoolCheckIntervalMin,omitempty"`

	AutoContinue    bool `json:"autoContinue,omitempty"`
	AutoContinueMax int  `json:"autoContinueMax,omitempty"`

	// RefusalFallbackModel answers turns the requested model refused; empty is off.
	RefusalFallbackModel string `json:"refusalFallbackModel,omitempty"`

	FilterClaudeCode bool `json:"filterClaudeCode,omitempty"`

	FilterEnvNoise bool `json:"filterEnvNoise,omitempty"`

	FilterStripBoundaries bool `json:"filterStripBoundaries,omitempty"`

	PromptFilterRules []PromptFilterRule `json:"promptFilterRules,omitempty"`

	ModelMappings []ModelMappingRule `json:"modelMappings"`

	ResponseHeaders []ResponseHeaderRule `json:"responseHeaders,omitempty"`

	LogLevel string `json:"logLevel,omitempty"`

	MaxRetriesPerAccount int `json:"maxRetriesPerAccount,omitempty"`
	MaxRetriesPerRequest int `json:"maxRetriesPerRequest,omitempty"`
	RetryBaseDelayMs     int `json:"retryBaseDelayMs,omitempty"`
	RetryMaxDelayMs      int `json:"retryMaxDelayMs,omitempty"`

	// UsageRefreshIntervalMinutes: nil is the default (30); 0 is off, so it is a pointer.
	UsageRefreshIntervalMinutes *int `json:"usageRefreshIntervalMinutes,omitempty"`

	TotalRequests   int     `json:"totalRequests,omitempty"`
	SuccessRequests int     `json:"successRequests,omitempty"`
	FailedRequests  int     `json:"failedRequests,omitempty"`
	TotalTokens     int     `json:"totalTokens,omitempty"`
	TotalCredits    float64 `json:"totalCredits,omitempty"`

	LogRetentionDays *int `json:"logRetentionDays,omitempty"`

	// Prometheus /metrics (metrics.go): off by default, read with a bearer token.
	MetricsEnabled bool   `json:"metricsEnabled,omitempty"`
	MetricsToken   string `json:"metricsToken,omitempty"`

	Backup BackupConfig `json:"backup,omitempty"`

	Alerts AlertsConfig `json:"alerts,omitzero"`

	// Public link through Tailscale Funnel (tunnel.go); off until switched on.
	Tunnel TunnelSettings `json:"tunnel,omitzero"`
}

type AccountInfo struct {
	Email             string
	UserId            string
	SubscriptionType  string
	SubscriptionTitle string
	DaysRemaining     int
	UsageCurrent      float64
	UsageLimit        float64
	UsagePercent      float64
	NextResetDate     string
	NextResetAt       int64
	LastRefresh       int64
	TrialUsageCurrent float64
	TrialUsageLimit   float64
	TrialUsagePercent float64
	TrialStatus       string
	TrialExpiresAt    int64
}

const Version = "4.3.8"

var (
	cfg     *Config
	cfgLock sync.RWMutex
)

// defaultModelMappings send the models Claude Code and Codex ask for out of the box to the two
// Claude models every free Kiro account serves. Each key is a model family and matches as a
// substring, so later versions are covered too; a model an account lists is served as is.
var defaultModelMappings = []ModelMappingRule{
	{Key: "claude-opus", Value: "claude-sonnet-4.5"},
	{Key: "claude-fable", Value: "claude-sonnet-4.5"},
	{Key: "claude-sonnet", Value: "claude-sonnet-4.5"},
	{Key: "claude-haiku", Value: "claude-haiku-4.5"},
	{Key: "gpt-5", Value: "claude-sonnet-4.5"},
}

func Init(path string) error {
	dir := filepath.Dir(path)
	if err := db.Init(dir); err != nil {
		return fmt.Errorf("db init: %w", err)
	}
	if err := Load(); err != nil {
		return err
	}
	if err := resetAdminTOTPIfAsked(); err != nil {
		return err
	}

	if err := LoadCredentials(); err != nil {
		return fmt.Errorf("load credentials: %w", err)
	}
	//! Not fatal: until it succeeds the accounts stay where they were, and the next start retries.
	if err := migrateAccountRows(); err != nil {
		logger.Errorf("[Accounts] Could not move the accounts to their own table: %v", err)
	}
	//! Not fatal either: the config still lacks the mark, so the next start tries again.
	if err := migratePriorityOrder(); err != nil {
		logger.Errorf("[Accounts] Could not turn the account priorities around to higher first: %v", err)
	}
	warnUnservedAPIKeyRegions()

	return nil
}

func Load() error {
	cfgLock.Lock()
	defer cfgLock.Unlock()

	raw, ok, err := getSetting("config")
	if err != nil {
		return err
	}
	if !ok {
		password := os.Getenv("ADMIN_PASSWORD")
		generated := password == ""
		if generated {
			var err error
			if password, err = generateAdminPassword(); err != nil {
				return err
			}
		}
		cfg = &Config{
			Password:                password,
			FirstRunPasswordPending: generated,
			Port:                    8080,
			Host:                    DefaultHost,
			RequireApiKey:           false,
			Accounts:                []Account{},
			PriorityHigherFirst:     true,
		}
		if err := saveLocked(); err != nil {
			return err
		}
		if generated {
			logger.Infof("Generated first-run admin password: %s", password)
		}
		return nil
	}

	var c Config
	if err := json.Unmarshal([]byte(raw), &c); err != nil {
		return err
	}
	cfg = &c
	shortened, err := shortenPendingAdminPasswordLocked()
	if err != nil {
		return err
	}
	if shortened {
		logger.Infof("Generated first-run admin password: %s", cfg.Password)
	}
	return nil
}

func Save() error {
	AutoSnapshotBeforeSave()
	return saveLocked()
}

// saveLocked writes the in-memory cfg to settings without acquiring cfgLock.
// Caller must already hold cfgLock for writing.
func saveLocked() error {
	data, err := json.Marshal(cfg)
	if err != nil {
		return err
	}
	return setSetting("config", string(data))
}

func SetPassword(password string) {
	cfgLock.Lock()
	defer cfgLock.Unlock()
	cfg.Password = password
	cfg.FirstRunPasswordPending = false
}

func Get() *Config {
	cfgLock.RLock()
	defer cfgLock.RUnlock()
	if cfg == nil {
		return nil
	}
	copyCfg := *cfg
	if cfg.Accounts != nil {
		copyCfg.Accounts = append([]Account(nil), cfg.Accounts...)
	}
	if cfg.ApiKeys != nil {
		copyCfg.ApiKeys = append([]ApiKeyEntry(nil), cfg.ApiKeys...)
	}
	if cfg.PromptFilterRules != nil {
		copyCfg.PromptFilterRules = append([]PromptFilterRule(nil), cfg.PromptFilterRules...)
	}
	if cfg.ModelMappings != nil {
		copyCfg.ModelMappings = append([]ModelMappingRule(nil), cfg.ModelMappings...)
	}
	if cfg.ProxyPool != nil {
		copyCfg.ProxyPool = append([]PoolProxy(nil), cfg.ProxyPool...)
	}
	return &copyCfg
}

func GetPassword() string {
	cfgLock.RLock()
	defer cfgLock.RUnlock()
	return cfg.Password
}

// envPort reads PORT: the port when it holds 1-65535, else 0, and the raw value.
func envPort() (int, string) {
	raw := strings.TrimSpace(os.Getenv("PORT"))
	if port, err := strconv.Atoi(raw); err == nil && port >= 1 && port <= 65535 {
		return port, raw
	}
	return 0, raw
}

// IgnoredPortEnv is a PORT that GetPort passes over: set, but not a port from 1 to 65535.
// Startup warns about it, or a typo would bind the stored port without a hint.
func IgnoredPortEnv() (string, bool) {
	port, raw := envPort()
	return raw, port == 0 && raw != ""
}

// GetPort is the port to listen on: PORT when it holds 1-65535 (a downloaded
// binary has no other way to move off a busy 8080), else the stored port, else 8080.
func GetPort() int {
	if port, _ := envPort(); port != 0 {
		return port
	}
	cfgLock.RLock()
	defer cfgLock.RUnlock()
	if cfg.Port == 0 {
		return 8080
	}
	return cfg.Port
}

// DefaultHost keeps the proxy and its admin panel reachable from this machine only.
const DefaultHost = "127.0.0.1"

// legacyDefaultHost is what older versions stored for every new install. No setting could
// change the host, so a stored 0.0.0.0 is that default, not a choice, and reads as DefaultHost.
const legacyDefaultHost = "0.0.0.0"

// GetHost is the address to listen on: LISTEN_HOST when set (0.0.0.0 accepts other machines,
// as Docker needs), else the stored host, else DefaultHost.
// GetHost is the address the server listens on, without brackets: main joins it with the port
// (net.JoinHostPort), which brackets an IPv6 host itself, so "[::1]" reads as "::1".
func GetHost() string {
	if host := strings.TrimSpace(os.Getenv("LISTEN_HOST")); host != "" {
		return unbracketHost(host)
	}
	cfgLock.RLock()
	defer cfgLock.RUnlock()
	if cfg.Host == "" || cfg.Host == legacyDefaultHost {
		return DefaultHost
	}
	return unbracketHost(cfg.Host)
}

func unbracketHost(host string) string {
	if strings.HasPrefix(host, "[") && strings.HasSuffix(host, "]") {
		return host[1 : len(host)-1]
	}
	return host
}

func GetAccounts() []Account {

	if CredentialsLoaded() {
		return GetCredentials()
	}

	cfgLock.RLock()
	defer cfgLock.RUnlock()
	accounts := make([]Account, len(cfg.Accounts))
	copy(accounts, cfg.Accounts)
	return accounts
}

// InRotation reports whether the pool may pick the account: switched on, not
// silenced and not held back by a ban or the admin's DISABLED status.
func InRotation(a Account) bool {
	return a.Enabled && !a.Silent && (a.BanStatus == "" || a.BanStatus == "ACTIVE")
}

func GetEnabledAccounts() []Account {
	all := GetAccounts()
	var accounts []Account
	for _, a := range all {
		if InRotation(a) {
			accounts = append(accounts, a)
		}
	}
	return accounts
}

func AddAccount(account Account) (err error) {
	normalizeAccountMetadata(&account)
	defer func() {
		if err == nil {
			notifyAccountsChanged(account.ID)
		}
	}()
	if IsAPIKeyAccount(&account) {
		if err := NormalizeAPIKeyAccount(&account); err != nil {
			return err
		}
		if !IsKiroServiceRegion(account.Region) {
			return ErrUnsupportedKiroAPIKeyRegion
		}
	}

	if CredentialsLoaded() {
		return AddCredential(account)
	}

	cfgLock.Lock()
	defer cfgLock.Unlock()
	//! Checked under the write lock so two concurrent imports of one key cannot both land.
	if hasKiroAPIKey(cfg.Accounts, account.KiroApiKey) {
		return ErrDuplicateKiroAPIKey
	}
	cfg.Accounts = append(cfg.Accounts, account)
	return Save()
}

func UpdateAccount(id string, account Account) (err error) {
	defer func() {
		if err == nil {
			notifyAccountsChanged(id)
		}
	}()

	if CredentialsLoaded() {
		return UpdateCredential(account)
	}

	cfgLock.Lock()
	defer cfgLock.Unlock()
	for i, a := range cfg.Accounts {
		if a.ID == id {
			preserveAccountCredentials(&account, a)
			preserveAccountMetadata(&account, a)
			cfg.Accounts[i] = account
			return Save()
		}
	}
	return fmt.Errorf("account not found: %s", id)
}

// MutateAccount runs mutate on the stored account under the store's write lock and saves it
// when mutate reports a change. A caller that holds an older copy of the account (a refresh, a
// ban on the request path) changes only the fields it owns this way: every field mutate leaves
// alone keeps its stored value, so an admin edit made after the copy was taken stays.
func MutateAccount(id string, mutate func(*Account) bool) (changed bool, err error) {
	defer func() {
		if err == nil && changed {
			notifyAccountsChanged(id)
		}
	}()
	if CredentialsLoaded() {
		credLock.Lock()
		defer credLock.Unlock()
		return mutateAccountLocked(credentials, id, mutate, saveCredentialsLocked)
	}
	cfgLock.Lock()
	defer cfgLock.Unlock()
	return mutateAccountLocked(cfg.Accounts, id, mutate, Save)
}

func mutateAccountLocked(accounts []Account, id string, mutate func(*Account) bool, save func() error) (bool, error) {
	for i := range accounts {
		if accounts[i].ID != id {
			continue
		}
		previous := accounts[i]
		if !mutate(&accounts[i]) {
			accounts[i] = previous
			return false, nil
		}
		accounts[i].ID = id
		if err := save(); err != nil {
			accounts[i] = previous
			return false, err
		}
		return true, nil
	}
	return false, fmt.Errorf("account not found: %s", id)
}

// AuthMethodExternalIdp marks a Microsoft Enterprise SSO account.
const AuthMethodExternalIdp = "external_idp"

func IsExternalIdpAccount(account *Account) bool {
	return account != nil && strings.EqualFold(strings.TrimSpace(account.AuthMethod), AuthMethodExternalIdp)
}

// Status/admin updates must not replace credentials rotated after their snapshot.
func preserveAccountCredentials(account *Account, current Account) {
	account.AccessToken = current.AccessToken
	account.RefreshToken = current.RefreshToken
	account.KiroApiKey = current.KiroApiKey
	account.ClientID = current.ClientID
	account.ClientSecret = current.ClientSecret
	account.AuthMethod = current.AuthMethod
	account.Provider = current.Provider
	account.Region = current.Region
	account.StartUrl = current.StartUrl
	account.ExpiresAt = current.ExpiresAt
	account.ProfileArn = current.ProfileArn
	account.ProfileArnPinned = current.ProfileArnPinned
	account.TokenEndpoint = current.TokenEndpoint
	account.IssuerURL = current.IssuerURL
	account.Scopes = current.Scopes
}

func UpdateAccountOverageStatus(id, status, capability string, cap, rate, current float64, checkedAt int64) (err error) {
	defer func() {
		if err == nil {
			notifyAccountsChanged(id)
		}
	}()
	if CredentialsLoaded() {
		return UpdateCredentialOverageStatus(id, status, capability, cap, rate, current, checkedAt)
	}

	cfgLock.Lock()
	defer cfgLock.Unlock()
	for i, a := range cfg.Accounts {
		if a.ID == id {
			if status != "" {
				cfg.Accounts[i].OverageStatus = status
			}
			if capability != "" {
				cfg.Accounts[i].OverageCapability = capability
			}
			cfg.Accounts[i].OverageCap = cap
			cfg.Accounts[i].OverageRate = rate
			cfg.Accounts[i].CurrentOverages = current
			if checkedAt > 0 {
				cfg.Accounts[i].OverageCheckedAt = checkedAt
			}
			return Save()
		}
	}
	return nil
}

func DisableAccountOverage(id string) error {
	return UpdateAccountOverageStatus(id, "DISABLED", "", 0, 0, 0, time.Now().Unix())
}

func SetAccountEnabled(id string, enabled bool) (err error) {
	defer func() {
		if err == nil {
			notifyAccountsChanged(id)
		}
	}()
	if CredentialsLoaded() {
		acc := GetCredentialByID(id)
		if acc == nil {
			return nil
		}
		acc.Enabled = enabled
		if !enabled {
			acc.BanStatus = "DISABLED"
			acc.BanTime = time.Now().Unix()
		}
		return UpdateCredential(*acc)
	}

	cfgLock.Lock()
	defer cfgLock.Unlock()
	for i := range cfg.Accounts {
		if cfg.Accounts[i].ID == id {
			cfg.Accounts[i].Enabled = enabled
			if !enabled {
				cfg.Accounts[i].BanStatus = "DISABLED"
				cfg.Accounts[i].BanTime = time.Now().Unix()
			}
			return Save()
		}
	}
	return nil
}

func SetAccountBanStatus(id, status, reason string) (err error) {
	defer func() {
		if err == nil {
			notifyAccountsChanged(id)
		}
	}()
	if CredentialsLoaded() {
		acc := GetCredentialByID(id)
		if acc == nil {
			return nil
		}
		acc.BanStatus = status
		acc.BanReason = reason
		acc.BanTime = time.Now().Unix()
		if status == "BANNED" || status == "DISABLED" {
			acc.Enabled = false
		}
		return UpdateCredential(*acc)
	}

	cfgLock.Lock()
	defer cfgLock.Unlock()
	for i := range cfg.Accounts {
		if cfg.Accounts[i].ID == id {
			cfg.Accounts[i].BanStatus = status
			cfg.Accounts[i].BanReason = reason
			cfg.Accounts[i].BanTime = time.Now().Unix()
			if status == "BANNED" || status == "DISABLED" {
				cfg.Accounts[i].Enabled = false
			}
			return Save()
		}
	}
	return nil
}

func UpdateAccountProfileArn(id, profileArn string) (err error) {
	defer func() {
		if err == nil {
			notifyAccountsChanged(id)
		}
	}()
	if CredentialsLoaded() {
		return UpdateCredentialProfileArn(id, profileArn)
	}

	cfgLock.Lock()
	defer cfgLock.Unlock()
	for i, a := range cfg.Accounts {
		if a.ID == id {
			if a.ProfileArnPinned {
				return nil
			}
			cfg.Accounts[i].ProfileArn = profileArn
			return Save()
		}
	}
	return fmt.Errorf("account not found: %s", id)
}

// PinAccountProfileArn stores an operator-chosen profile ARN that automatic
// resolution will not replace. An empty ARN clears the pin and the ARN so the
// next request resolves the profile automatically again.
func PinAccountProfileArn(id, profileArn string) (err error) {
	defer func() {
		if err == nil {
			notifyAccountsChanged(id)
		}
	}()
	profileArn = strings.TrimSpace(profileArn)
	if CredentialsLoaded() {
		return PinCredentialProfileArn(id, profileArn)
	}

	cfgLock.Lock()
	defer cfgLock.Unlock()
	for i, a := range cfg.Accounts {
		if a.ID == id {
			cfg.Accounts[i].ProfileArn = profileArn
			cfg.Accounts[i].ProfileArnPinned = profileArn != ""
			return Save()
		}
	}
	return fmt.Errorf("account not found: %s", id)
}

func DeleteAccount(id string) (err error) {
	defer func() {
		if err == nil {
			notifyAccountsChanged(id)
		}
	}()

	if CredentialsLoaded() {
		return RemoveCredential(id)
	}

	cfgLock.Lock()
	defer cfgLock.Unlock()
	for i, a := range cfg.Accounts {
		if a.ID == id {
			cfg.Accounts = append(cfg.Accounts[:i], cfg.Accounts[i+1:]...)
			return Save()
		}
	}
	return nil
}

func UpdateAccountToken(id, accessToken, refreshToken string, expiresAt int64) (err error) {
	defer func() {
		if err == nil {
			notifyAccountsChanged(id)
		}
	}()
	if CredentialsLoaded() {
		return UpdateCredentialToken(id, accessToken, refreshToken, expiresAt)
	}

	cfgLock.Lock()
	defer cfgLock.Unlock()
	for i, a := range cfg.Accounts {
		if a.ID == id {
			cfg.Accounts[i].AccessToken = accessToken
			if refreshToken != "" {
				cfg.Accounts[i].RefreshToken = refreshToken
			}
			cfg.Accounts[i].ExpiresAt = expiresAt
			return Save()
		}
	}
	return fmt.Errorf("account not found: %s", id)
}

func IsApiKeyRequired() bool {
	cfgLock.RLock()
	defer cfgLock.RUnlock()
	return cfg.RequireApiKey
}

func UpdateSettingsPatch(requireApiKey *bool, password string) error {
	return updateSettingsPatch(requireApiKey, password, false)
}

// UpdateSettingsPatchGuarded is UpdateSettingsPatch that returns
// ErrApiKeyLockout, and saves nothing, instead of turning requireApiKey on
// while no key is enabled.
func UpdateSettingsPatchGuarded(requireApiKey *bool, password string) error {
	return updateSettingsPatch(requireApiKey, password, true)
}

func updateSettingsPatch(requireApiKey *bool, password string, guard bool) error {
	cfgLock.Lock()
	defer cfgLock.Unlock()
	if guard && requireApiKey != nil && *requireApiKey && !cfg.RequireApiKey && countEnabledApiKeysLocked() == 0 {
		return ErrApiKeyLockout
	}
	if requireApiKey != nil {
		cfg.RequireApiKey = *requireApiKey
	}
	if password != "" {
		cfg.Password = password
		cfg.FirstRunPasswordPending = false
	}
	return Save()
}

func UpdateStats(totalReq, successReq, failedReq, totalTokens int, totalCredits float64) error {
	cfgLock.Lock()
	defer cfgLock.Unlock()
	cfg.TotalRequests = totalReq
	cfg.SuccessRequests = successReq
	cfg.FailedRequests = failedReq
	cfg.TotalTokens = totalTokens
	cfg.TotalCredits = totalCredits
	return Save()
}

func UpdateAccountStats(id string, requestCount, errorCount, totalTokens int, totalCredits float64, lastUsed int64) error {

	if CredentialsLoaded() {
		return UpdateCredentialStats(id, requestCount, errorCount, totalTokens, totalCredits, lastUsed)
	}

	cfgLock.Lock()
	defer cfgLock.Unlock()
	for i, a := range cfg.Accounts {
		if a.ID == id {
			cfg.Accounts[i].RequestCount = requestCount
			cfg.Accounts[i].ErrorCount = errorCount
			cfg.Accounts[i].TotalTokens = totalTokens
			cfg.Accounts[i].TotalCredits = totalCredits
			cfg.Accounts[i].LastUsed = lastUsed
			return Save()
		}
	}
	return nil
}

func UpdateAccountInfo(id string, info AccountInfo) (err error) {
	defer func() {
		if err == nil {
			notifyAccountsChanged(id)
		}
	}()

	if CredentialsLoaded() {

		acc := GetCredentialByID(id)
		if acc != nil {
			if info.Email != "" {
				acc.Email = info.Email
			}
			if info.UserId != "" {
				acc.UserId = info.UserId
			}
			if info.Email != "" || info.UserId != "" {
				if err := UpdateCredential(*acc); err != nil {
					return err
				}
			}
		}
		return UpdateCredentialInfo(id, info)
	}

	cfgLock.Lock()
	defer cfgLock.Unlock()
	for i, a := range cfg.Accounts {
		if a.ID == id {
			if info.Email != "" {
				cfg.Accounts[i].Email = info.Email
			}
			if info.UserId != "" {
				cfg.Accounts[i].UserId = info.UserId
			}
			cfg.Accounts[i].SubscriptionType = info.SubscriptionType
			cfg.Accounts[i].SubscriptionTitle = info.SubscriptionTitle
			cfg.Accounts[i].DaysRemaining = info.DaysRemaining
			cfg.Accounts[i].UsageCurrent = info.UsageCurrent
			cfg.Accounts[i].UsageLimit = info.UsageLimit
			cfg.Accounts[i].UsagePercent = info.UsagePercent
			cfg.Accounts[i].NextResetDate = info.NextResetDate
			cfg.Accounts[i].NextResetAt = info.NextResetAt
			cfg.Accounts[i].LastRefresh = info.LastRefresh
			cfg.Accounts[i].TrialUsageCurrent = info.TrialUsageCurrent
			cfg.Accounts[i].TrialUsageLimit = info.TrialUsageLimit
			cfg.Accounts[i].TrialUsagePercent = info.TrialUsagePercent
			cfg.Accounts[i].TrialStatus = info.TrialStatus
			cfg.Accounts[i].TrialExpiresAt = info.TrialExpiresAt
			return Save()
		}
	}
	return nil
}

func GetFilterClaudeCode() bool {
	cfgLock.RLock()
	defer cfgLock.RUnlock()
	if cfg == nil {
		return false
	}
	return cfg.FilterClaudeCode
}

func GetFilterEnvNoise() bool {
	cfgLock.RLock()
	defer cfgLock.RUnlock()
	if cfg == nil {
		return false
	}
	return cfg.FilterEnvNoise
}

func GetFilterStripBoundaries() bool {
	cfgLock.RLock()
	defer cfgLock.RUnlock()
	if cfg == nil {
		return false
	}
	return cfg.FilterStripBoundaries
}

type PromptFilterConfig struct {
	FilterClaudeCode      bool               `json:"filterClaudeCode"`
	FilterEnvNoise        bool               `json:"filterEnvNoise"`
	FilterStripBoundaries bool               `json:"filterStripBoundaries"`
	Rules                 []PromptFilterRule `json:"rules"`
}

func GetPromptFilterConfig() PromptFilterConfig {
	cfgLock.RLock()
	defer cfgLock.RUnlock()
	if cfg == nil {
		return PromptFilterConfig{Rules: []PromptFilterRule{}}
	}
	rules := make([]PromptFilterRule, len(cfg.PromptFilterRules))
	copy(rules, cfg.PromptFilterRules)
	return PromptFilterConfig{
		FilterClaudeCode:      cfg.FilterClaudeCode,
		FilterEnvNoise:        cfg.FilterEnvNoise,
		FilterStripBoundaries: cfg.FilterStripBoundaries,
		Rules:                 rules,
	}
}

func UpdatePromptFilterConfig(filterClaudeCode, filterEnvNoise, filterStripBoundaries bool, rules []PromptFilterRule) error {
	cfgLock.Lock()
	defer cfgLock.Unlock()
	cfg.FilterClaudeCode = filterClaudeCode
	cfg.FilterEnvNoise = filterEnvNoise
	cfg.FilterStripBoundaries = filterStripBoundaries
	if rules != nil {
		cfg.PromptFilterRules = rules
	}
	return Save()
}

func GetPromptFilterRules() []PromptFilterRule {
	cfgLock.RLock()
	defer cfgLock.RUnlock()
	if cfg == nil {
		return nil
	}
	rules := make([]PromptFilterRule, len(cfg.PromptFilterRules))
	copy(rules, cfg.PromptFilterRules)
	return rules
}

func DefaultModelMappings() []ModelMappingRule {
	return copyModelMappings(defaultModelMappings)
}

func GetModelMappings() []ModelMappingRule {
	cfgLock.RLock()
	defer cfgLock.RUnlock()
	if cfg == nil || cfg.ModelMappings == nil {
		return DefaultModelMappings()
	}
	return copyModelMappings(cfg.ModelMappings)
}

func UpdateModelMappings(mappings []ModelMappingRule) error {
	cleaned, err := normalizeModelMappings(mappings)
	if err != nil {
		return err
	}
	cfgLock.Lock()
	defer cfgLock.Unlock()
	cfg.ModelMappings = cleaned
	return Save()
}

func copyModelMappings(mappings []ModelMappingRule) []ModelMappingRule {
	if mappings == nil {
		return nil
	}
	copied := make([]ModelMappingRule, len(mappings))
	copy(copied, mappings)
	return copied
}

type ThinkingConfig struct {
	Suffix       string `json:"suffix"`
	OpenAIFormat string `json:"openaiFormat"`
	ClaudeFormat string `json:"claudeFormat"`
}

func GetThinkingConfig() ThinkingConfig {
	cfgLock.RLock()
	defer cfgLock.RUnlock()

	suffix := cfg.ThinkingSuffix
	if suffix == "" {
		suffix = "-thinking"
	}
	openaiFormat := cfg.OpenAIThinkingFormat
	if openaiFormat == "" {
		openaiFormat = "reasoning_content"
	}
	claudeFormat := cfg.ClaudeThinkingFormat
	if claudeFormat == "" {
		claudeFormat = "thinking"
	}

	return ThinkingConfig{
		Suffix:       suffix,
		OpenAIFormat: openaiFormat,
		ClaudeFormat: claudeFormat,
	}
}

func UpdateThinkingConfig(suffix, openaiFormat, claudeFormat string) error {
	cfgLock.Lock()
	defer cfgLock.Unlock()
	cfg.ThinkingSuffix = suffix
	cfg.OpenAIThinkingFormat = openaiFormat
	cfg.ClaudeThinkingFormat = claudeFormat
	return Save()
}

func GetPreferredEndpoint() string {
	cfgLock.RLock()
	defer cfgLock.RUnlock()
	if cfg.PreferredEndpoint == "" {
		return "auto"
	}
	return cfg.PreferredEndpoint
}

func UpdatePreferredEndpoint(endpoint string) error {
	cfgLock.Lock()
	defer cfgLock.Unlock()
	cfg.PreferredEndpoint = endpoint
	return Save()
}

func GetEndpointFallback() bool {
	cfgLock.RLock()
	defer cfgLock.RUnlock()
	if cfg.EndpointFallback == nil {
		return true
	}
	return *cfg.EndpointFallback
}

func UpdateEndpointFallback(enabled bool) error {
	cfgLock.Lock()
	defer cfgLock.Unlock()
	cfg.EndpointFallback = &enabled
	return Save()
}

func GetProxyURL() string {
	cfgLock.RLock()
	defer cfgLock.RUnlock()
	return cfg.ProxyURL
}

func UpdateProxySettings(proxyURL string) error {
	cfgLock.Lock()
	defer cfgLock.Unlock()
	cfg.ProxyURL = proxyURL
	return Save()
}

func GetAllowOverUsage() bool {
	cfgLock.RLock()
	defer cfgLock.RUnlock()
	if cfg == nil {
		return false
	}
	return cfg.AllowOverUsage
}

func UpdateAllowOverUsage(allow bool) error {
	cfgLock.Lock()
	defer cfgLock.Unlock()
	cfg.AllowOverUsage = allow
	return Save()
}

// GetLenientStreamIntegrity reports whether a stream carrying answer text counts
// as complete without metering or a stop reason. Off by default: the same shape
// is what a stream truncated mid-answer leaves behind.
func GetLenientStreamIntegrity() bool {
	cfgLock.RLock()
	defer cfgLock.RUnlock()
	if cfg == nil {
		return false
	}
	return cfg.LenientStreamIntegrity
}

// GetStopRepetition reports whether a reply that only repeats itself is ended. Off by default:
// a client may have asked for one.
func GetStopRepetition() bool {
	cfgLock.RLock()
	defer cfgLock.RUnlock()
	if cfg == nil {
		return false
	}
	return cfg.StopRepetition
}

func UpdateStopRepetition(enabled bool) error {
	cfgLock.Lock()
	defer cfgLock.Unlock()
	cfg.StopRepetition = enabled
	return Save()
}

func UpdateLenientStreamIntegrity(lenient bool) error {
	cfgLock.Lock()
	defer cfgLock.Unlock()
	cfg.LenientStreamIntegrity = lenient
	return Save()
}

// GetSessionAffinity reports whether follow-up turns of a conversation go back
// to the account that served the previous turn. On by default: that account
// already holds the conversation's prompt cache.
func GetSessionAffinity() bool {
	cfgLock.RLock()
	defer cfgLock.RUnlock()
	if cfg == nil || cfg.SessionAffinity == nil {
		return true
	}
	return *cfg.SessionAffinity
}

func UpdateSessionAffinity(enabled bool) error {
	cfgLock.Lock()
	defer cfgLock.Unlock()
	cfg.SessionAffinity = &enabled
	return Save()
}

// GetStructuredToolHistory reports whether earlier tool calls and their results
// are replayed to Kiro as structured toolUses/toolResults instead of narrated
// text. On by default: narrated history taught the model to describe a tool
// call and stop without making it.
func GetStructuredToolHistory() bool {
	cfgLock.RLock()
	defer cfgLock.RUnlock()
	if cfg == nil || cfg.StructuredToolHistory == nil {
		return true
	}
	return *cfg.StructuredToolHistory
}

func UpdateStructuredToolHistory(enabled bool) error {
	cfgLock.Lock()
	defer cfgLock.Unlock()
	cfg.StructuredToolHistory = &enabled
	return Save()
}

func GetLogLevel() string {
	cfgLock.RLock()
	defer cfgLock.RUnlock()
	if cfg == nil {
		return "info"
	}
	if cfg.LogLevel == "" {
		return "info"
	}
	return cfg.LogLevel
}

func GetRetryConfig() (maxPerAccount, maxPerRequest, baseDelayMs, maxDelayMs int) {
	cfgLock.RLock()
	defer cfgLock.RUnlock()

	maxPerAccount = 3
	maxPerRequest = 9
	baseDelayMs = 100
	maxDelayMs = 5000

	if cfg != nil {
		if cfg.MaxRetriesPerAccount > 0 {
			maxPerAccount = cfg.MaxRetriesPerAccount
		}
		if cfg.MaxRetriesPerRequest > 0 {
			maxPerRequest = cfg.MaxRetriesPerRequest
		}
		if cfg.RetryBaseDelayMs > 0 {
			baseDelayMs = cfg.RetryBaseDelayMs
		}
		if cfg.RetryMaxDelayMs > 0 {
			maxDelayMs = cfg.RetryMaxDelayMs
		}
	}

	return
}

func UpdateLogLevel(level string) error {
	cfgLock.Lock()
	defer cfgLock.Unlock()
	cfg.LogLevel = level
	return Save()
}

// defaultKiroVersion is the Kiro IDE release requests advertise until the proxy has fetched
// Kiro's current one (kiro_version.go), which then takes over: the upstream API rejects stale
// KiroIDE-<version> user agents. Bump it now and then so a fresh start without network access
// is not far behind.
const defaultKiroVersion = "1.4.178"

type KiroClientConfig struct {
	KiroVersion   string
	SystemVersion string
	NodeVersion   string
}

func GetKiroClientConfig() KiroClientConfig {
	cfgLock.RLock()
	defer cfgLock.RUnlock()

	//! Mirror the Kiro IDE build that the proxy impersonates: Kiro's latest stable once fetched,
	//! since the upstream client-version gate rejects old ones with 403 FEATURE_NOT_SUPPORTED.
	//! config.kiroVersion overrides it.
	kiroVersion := advertisedKiroVersion()
	if cfg != nil && cfg.KiroVersion != "" {
		kiroVersion = cfg.KiroVersion
	}

	systemVersion := ""
	if cfg != nil {
		systemVersion = cfg.SystemVersion
	}
	if systemVersion == "" {
		systemVersion = defaultSystemVersion()
	}

	nodeVersion := "22.22.0"
	if cfg != nil && cfg.NodeVersion != "" {
		nodeVersion = cfg.NodeVersion
	}

	return KiroClientConfig{
		KiroVersion:   kiroVersion,
		SystemVersion: systemVersion,
		NodeVersion:   nodeVersion,
	}
}

func defaultSystemVersion() string {
	switch runtime.GOOS {
	case "windows":
		return "win32#10.0.22631"
	case "darwin":
		return "darwin#24.6.0"
	default:
		return "linux#6.6.87"
	}
}
