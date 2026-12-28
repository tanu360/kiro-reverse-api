import type { Lang } from "@/lib/i18n";

export interface SuccessResponse {
  success: true;
}

export type ServerErrorCode =
  | "api_key_lockout"
  | "backup_not_found"
  | "backup_invalid_json"
  | "backup_unsupported_format"
  | "backup_unsupported_version"
  | "backup_schema_mismatch"
  | "backup_upload_failed"
  | "invalid_cadence"
  | "invalid_keep"
  | "invalid_json"
  | "unauthorized"
  | "not_found"
  | "too_many_password_attempts"
  | "too_many_code_attempts"
  | "too_many_key_attempts"
  | "invalid_usage_range"
  | "invalid_usage_ref"
  | "invalid_tz_offset"
  | "account_not_found"
  | "api_key_not_found"
  | "no_account_ids"
  | "duplicates_changed"
  | "not_overage_capable"
  | "overage_failed"
  | "models_refresh_failed"
  | "invalid_region"
  | "start_url_required"
  | "bearer_token_required"
  | "refresh_token_required"
  | "kiro_api_key_empty"
  | "kiro_api_key_invalid"
  | "kiro_api_key_region"
  | "kiro_api_key_region_unsupported"
  | "kiro_api_key_duplicate"
  | "token_refresh_failed"
  | "profile_arn_invalid"
  | "profile_not_available"
  | "profile_verify_failed"
  | "no_kiro_profile"
  | "api_key_account_no_profile"
  | "auto_continue_max_range"
  | "log_retention_range"
  | "log_level_invalid"
  | "routing_mode_invalid"
  | "priority_range"
  | "image_resize_dimension_range"
  | "image_resize_size_range"
  | "account_rpm_limit_range"
  | "self_heal_interval_range"
  | "self_heal_rounds_range"
  | "password_too_short"
  | "invalid_endpoint"
  | "invalid_api_domain"
  | "proxy_url_scheme"
  | "proxy_url_invalid"
  | "proxy_password_masked"
  | "api_key_empty"
  | "api_key_exists"
  | "api_key_collision"
  | "token_limit_negative"
  | "credit_limit_negative"
  | "call_limit_negative"
  | "api_key_unknown_account"
  | "api_key_rpm_limit_range"
  | "api_key_expiry_invalid"
  | "api_key_routing_mode_invalid"
  | "api_key_too_many_models"
  | "api_key_model_too_long"
  | "api_key_too_many_tags"
  | "alert_no_channels"
  | "alert_summary_time_range"
  | "model_mappings_too_many"
  | "model_mapping_empty"
  | "model_mapping_no_source"
  | "model_mapping_no_target"
  | "model_id_too_long"
  | "model_id_invalid_chars"
  | "model_mapping_self"
  | "model_mapping_duplicate"
  | "model_mapping_chain"
  | "sso_register_failed"
  | "sso_session_expired"
  | "sso_timeout"
  | "sso_denied"
  | "sso_check_failed"
  | "sso_state_mismatch"
  | "sso_no_code"
  | "sso_token_rejected"
  | "sso_token_flow_failed"
  | "invalid_callback_url"
  | "callback_url_wrong_address"
  | "kiro_sign_in_failed"
  | "microsoft_too_many_sessions"
  | "microsoft_not_enterprise"
  | "microsoft_canceled"
  | "microsoft_duplicate"
  | "microsoft_denied"
  | "microsoft_token_failed"
  | "microsoft_tenant_mismatch"
  | "microsoft_credential_invalid"
  | "microsoft_profile_unresolved"
  | "relogin_identity_mismatch"
  | "relogin_pending_not_found"
  | "relogin_single_credential"
  | "relogin_other_account"
  | "usage_refresh_interval_range"
  | "tag_required"
  | "totp_required"
  | "totp_invalid"
  | "totp_reused"
  | "totp_challenge_expired"
  | "totp_setup_expired"
  | "totp_already_enabled"
  | "totp_not_enabled"
  | "totp_reset_by_env"
  | "totp_proof_required"
  | "admin_password_wrong"
  | "request_not_found"
  | "request_body_missing"
  | "replay_account_invalid"
  | "conversation_not_found"
  | "weight_range"
  | "credit_limit_range"
  | "tunnel_hostname"
  | "tunnel_rename_remote"
  | "tunnel_logout"
  | "alert_channel_invalid"
  | "alert_channel_not_found"
  | "batch_action_invalid"
  | "thinking_format_invalid"
  | "update_version"
  | "update_unsupported"
  | "update_busy"
  | "update_not_ready"
  | "account_refresh_failed"
  | "account_test_failed"
  | "models_load_failed"
  | "profiles_load_failed"
  | "microsoft_sign_in_failed"
  | "save_failed"
  | "internal_error"
  | "user_key_required"
  | "user_key_invalid"
  | "user_session_expired"
  | "user_usage_busy";

export interface SessionCreateResponse {
  token: string;
  expiresAt: number;
}
export interface SessionChallengeResponse {
  twoFactorRequired: true;
  challenge: string;
  expiresAt: number;
}
export interface SessionTicketResponse {
  ticket: string;
  expiresAt: number;
}
export interface FirstRunResponse {
  password: string;
}

export type AdminEventType =
  | "hello"
  | "observe_tick"
  | "backup_created"
  | "backup_restored"
  | "backup_deleted"
  | "accounts_changed"
  | "api_keys_changed"
  | "settings_changed"
  | "stats_reset"
  | "account_heal"
  | "update_changed";

interface StatsResponse {
  status: "ok";
  version: string;
  accounts: number;
  available: number;
  accountCreditsUsed: number;
  accountCreditsLimit: number;
  accountCreditsProxy: number;
  totalRequests: number;
  successRequests: number;
  failedRequests: number;
  totalTokens: number;
  totalCredits: number;
  successTokens: number;
  successInTokens: number;
  successOutTokens: number;
  successCredits: number;
  totalErrorEvents: number;
  uptime: number;
}
export interface StatusResponse extends StatsResponse {
  totalBanned: number;
  todayBanned: number;
  totalExhausted: number;
}

export interface VersionResponse {
  version: string;
  os?: string;
  arch?: string;
  docker?: boolean;
}
export interface MachineIdResponse {
  machineId: string;
}
export interface RemoteVersionJson {
  version: string;
  changelog?: string;
  translations?: Partial<Record<Lang, string>>;
  download?: string;
}

export interface AddedAccountRef {
  id: string;
  email: string;
  updated?: boolean;
}
export interface AddAccountResponse {
  success: true;
  account: AddedAccountRef;
  relogin?: boolean;
  identityVerified?: boolean;
  identityReplaced?: boolean;
}
export interface ReloginMismatchBody {
  success: false;
  error: string;
  code: "relogin_identity_mismatch";
  pendingId: string;
  accountId: string;
  currentEmail: string;
  incomingEmail: string;
  expiresIn: number;
}
export interface ReloginOtherAccountBody {
  success: false;
  error: string;
  code: "relogin_other_account";
  accountId: string;
  otherAccountId: string;
  otherEmail: string;
  saved: boolean;
}

export interface IamSsoStartRequest {
  startUrl: string;
  region?: string;
  reloginAccountId?: string;
}
export interface IamSsoStartResponse {
  sessionId: string;
  authorizeUrl: string;
  expiresIn: number;
}
export interface IamSsoCompleteRequest {
  sessionId: string;
  callbackUrl: string;
}
export type IamSsoCompleteResponse = AddAccountResponse;

export interface MicrosoftStartRequest {
  reloginAccountId?: string;
}
export interface MicrosoftStartResponse {
  sessionId: string;
  authorizeUrl: string;
  expiresIn: number;
  stage: "kiro";
}
export interface MicrosoftCompleteRequest {
  sessionId: string;
  callbackUrl: string;
}
export interface KiroProfile {
  arn: string;
  name?: string;
  region: string;
}
export type MicrosoftCompleteResponse =
  | { success: true; stage: "microsoft"; authorizeUrl: string }
  | { success: true; stage: "profile"; selectionId: string; profiles: KiroProfile[] }
  | {
      success: true;
      stage: "complete";
      account: AddedAccountRef;
      relogin?: boolean;
      identityVerified?: boolean;
      identityReplaced?: boolean;
      warning?: string;
      warningCode?: ServerErrorCode;
      warningDetail?: string;
    };
export interface MicrosoftSelectProfileRequest {
  selectionId: string;
  profileArn: string;
}
export type MicrosoftSelectProfileResponse = Extract<
  MicrosoftCompleteResponse,
  { stage: "complete" }
>;
export interface MicrosoftCancelRequest {
  sessionId?: string;
  selectionId?: string;
}

export interface BuilderIdStartRequest {
  region?: string;
  reloginAccountId?: string;
}
export interface BuilderIdStartResponse {
  sessionId: string;
  userCode: string;
  verificationUri: string;
  interval: number;
}
export interface BuilderIdPollRequest {
  sessionId: string;
}
export type BuilderIdPollResponse =
  | { success: true; completed: false; status: "pending" | "slow_down"; interval: number }
  | ({ success: true; completed: true } & Omit<AddAccountResponse, "success">);

export interface SsoTokenImportRequest {
  bearerToken: string;
  region?: string;
  reloginAccountId?: string;
}
export interface SsoTokenImportFailure {
  error: string;
  code: ServerErrorCode;
  detail?: string;
}
export interface SsoTokenImportResponse {
  success: true;
  accounts: AddedAccountRef[] | null;
  errors: SsoTokenImportFailure[] | null;
}
export type SsoTokenReloginResponse = AddAccountResponse;

export interface CredentialsImportRequest {
  accessToken?: string;
  refreshToken?: string;
  kiroApiKey?: string;
  clientId?: string;
  clientSecret?: string;
  authMethod?: string;
  provider?: string;
  region?: string;
  email?: string;
  nickname?: string;
  notes?: string;
  tags?: string[];
  creditLimit?: number;
  userId?: string;
  profileArn?: string;
  tokenEndpoint?: string;
  issuerUrl?: string;
  scopes?: string;
  reloginAccountId?: string;
}
export type CredentialsImportResponse = AddAccountResponse;

// `(string & {})` keeps autocomplete for known values while accepting any string.
type BanStatus = "" | "ACTIVE" | "BANNED" | "SUSPENDED" | (string & {});
type OverageStatus = "" | "ENABLED" | "DISABLED" | (string & {});
export type AuthMethod =
  | "idc"
  | "social"
  | "builderid"
  | "external_idp"
  | "api_key"
  | "apikey"
  | "github"
  | "google"
  | (string & {});

export interface Account {
  id: string;
  email: string;
  userId: string;
  nickname: string;
  notes: string;
  tags: string[];
  authMethod: AuthMethod;
  provider: string;
  region: string;
  profileArn: string;
  profileArnPinned: boolean;
  activeRegion: string;
  enabled: boolean;
  silent: boolean;
  silentReason: string;
  silentTime: number;
  banStatus: BanStatus;
  banReason: string;
  banTime: number;
  expiresAt: number;
  hasToken: boolean;
  machineId: string;
  weight: number;
  priority: number;
  creditLimit: number;
  creditLimitHit: boolean;
  overageStatus: OverageStatus;
  overageCapability: string;
  overageCap: number;
  overageRate: number;
  currentOverages: number;
  overageCheckedAt: number;
  proxyURL: string;
  subscriptionType: string;
  subscriptionTitle: string;
  daysRemaining: number;
  usageCurrent: number;
  usageLimit: number;
  // A fraction 0..1, not a percentage.
  usagePercent: number;
  nextResetDate: string;
  nextResetAt?: number;
  lastRefresh: number;
  trialUsageCurrent: number;
  trialUsageLimit: number;
  trialUsagePercent: number;
  trialStatus: string;
  trialExpiresAt: number;
  bonuses: AccountBonus[];
  requestCount: number;
  errorCount: number;
  totalTokens: number;
  totalCredits: number;
  lastUsed: number;
}

export interface AccountListParams {
  search?: string;
  status?: string;
  plan?: string;
  auth?: string;
  region?: string;
  enabled?: "on" | "off";
  tag?: string;
  sort?: string;
  order?: "asc" | "desc";
}

export interface AccountsPageParams extends AccountListParams {
  page?: number;
  pageSize?: number;
}

export interface AccountFilterOption {
  value: string;
  label: string;
  count: number;
}

export interface AccountsPage {
  accounts: Account[];
  total: number;
  page: number;
  pageSize: number;
  allAccounts: number;
  inRotation: number;
  filters: Record<"status" | "plan" | "auth" | "region" | "enabled" | "tag", AccountFilterOption[]>;
}

export type AccountRef = Pick<Account, "id" | "email" | "banStatus">;

export interface AccountFull extends Omit<Account, "hasToken" | "activeRegion"> {
  accessToken: string;
  refreshToken: string;
  kiroApiKey: string;
  clientId: string;
  clientSecret: string;
  tokenEndpoint: string;
  issuerUrl: string;
  scopes: string;
}

export interface UpdateAccountRequest {
  enabled?: boolean;
  nickname?: string;
  machineId?: string;
  weight?: number;
  priority?: number;
  creditLimit?: number;
  proxyURL?: string;
  silent?: boolean;
  silentReason?: string;
  notes?: string;
  tags?: string[];
}

export type BatchAction = "enable" | "disable" | "refresh" | "refreshModels" | "delete";
export type BatchTagAction = "addTag" | "removeTag";
export type BatchAccountsRequest =
  | { ids: string[]; action: BatchAction }
  | { ids: string[]; action: BatchTagAction; tag: string };
export interface AccountActionResult {
  id: string;
  ok: boolean;
  error?: string;
  code?: ServerErrorCode;
  detail?: string;
  status?: "not_found" | "suspended" | "tag_limit";
}
export interface BatchEnableDisableResponse {
  success: true;
  count: number;
  failed: number;
  results: AccountActionResult[];
}
export interface BatchRefreshResponse {
  success: true;
  refreshed: number;
  suspended: number;
  failed: number;
  results: AccountActionResult[];
}
export interface BatchRefreshModelsResponse {
  success: true;
  refreshed: number;
  failed: number;
  models: number;
  results: AccountActionResult[];
}
export interface BatchDeleteResponse {
  success: true;
  deleted: number;
  failed: number;
  results: AccountActionResult[];
}
export type BatchAccountsResponse =
  | BatchEnableDisableResponse
  | BatchRefreshResponse
  | BatchRefreshModelsResponse
  | BatchDeleteResponse;

// PascalCase because the Go struct has no json tags.
export interface AccountInfo {
  Email: string;
  UserId: string;
  SubscriptionType: string;
  SubscriptionTitle: string;
  DaysRemaining: number;
  UsageCurrent: number;
  UsageLimit: number;
  UsagePercent: number;
  NextResetDate: string;
  LastRefresh: number;
  TrialUsageCurrent: number;
  TrialUsageLimit: number;
  TrialUsagePercent: number;
  TrialStatus: string;
  TrialExpiresAt: number;
  Bonuses: AccountBonus[];
}

// A grant of extra credits beside the plan's. expiresAt is unix seconds, 0 when Kiro gave none.
export interface AccountBonus {
  code: string;
  type: string;
  name: string;
  usageCurrent: number;
  usageLimit: number;
  status: string;
  expiresAt: number;
}
export type RefreshAccountResponse =
  | { success: true; info: AccountInfo }
  | { success: true; message: "Account status updated"; info?: undefined };

export interface TestAccountRequest {
  model?: string;
}
export interface TestAccountResponse {
  success: true;
  reply: string;
  model: string;
  stopReason: string;
  reasoning: string;
  inputTokens: number;
  outputTokens: number;
  credits: number;
  contextUsage: number;
}

export interface ModelInfo {
  modelId: string;
  modelName: string;
  description: string;
  supportedInputTypes: string[];
  rateMultiplier: number;
  additionalModelRequestFieldsSchema?: Record<string, unknown>;
  tokenLimits: { maxInputTokens: number; maxOutputTokens: number } | null;
}
export interface AccountModelsResponse {
  success: true;
  models: ModelInfo[];
}
export interface AccountModelsCachedResponse {
  success: true;
  models: string[];
}
export interface RefreshAccountModelsResponse {
  success: true;
  count: number;
}
export interface RefreshAllModelsResponse {
  success: true;
  accounts: number;
  refreshed: number;
  failed: number;
  models: number;
  results: AccountActionResult[];
}

export interface OverageResponse {
  success: true;
  overageStatus: OverageStatus;
  overageCapability: string;
  subscriptionTitle: string;
  overageCap: number;
  overageRate: number;
  currentOverages: number;
  overageCheckedAt: number;
}

export interface AccountProfile {
  arn: string;
  name: string;
  region: string;
  current: boolean;
}
export interface AccountProfilesResponse {
  success: true;
  profiles: AccountProfile[];
  currentArn: string;
  activeRegion: string;
  pinned: boolean;
}
export type SetAccountProfileResponse =
  | { success: true; pinned: false }
  | { success: true; pinned: true; profileArn: string; region: string };

interface ExportCredentials {
  accessToken: string;
  csrfToken: string;
  refreshToken: string;
  kiroApiKey?: string;
  clientId?: string;
  clientSecret?: string;
  region?: string;
  expiresAt: number;
  authMethod?: string;
  provider?: string;
  tokenEndpoint?: string;
  issuerUrl?: string;
  scopes?: string;
}
export interface ExportAccount {
  id: string;
  email: string;
  nickname?: string;
  notes?: string;
  idp: string;
  userId?: string;
  profileArn?: string;
  machineId?: string;
  credentials: ExportCredentials;
  subscription: { type: "Free" | "Pro" | "Pro_Plus"; title?: string };
  usage: { current: number; limit: number; percentUsed: number; lastUpdated: number };
  creditLimit?: number;
  tags: string[];
  status: "active";
  createdAt: number;
  lastUsedAt: number;
}
export interface ExportData {
  version: string;
  exportedAt: number;
  accounts: ExportAccount[];
  groups: unknown[];
  tags: unknown[];
}

interface ObserveSeries {
  rpm: number[];
  errRate: number[];
  inTpm: number[];
  outTpm: number[];
  credits: number[];
}

export interface ObserveOverview {
  startedAt: number;
  nowUnix: number;
  rpm1: number;
  rpm5Avg: number;
  errRate5: number;
  inTpm5: number;
  outTpm5: number;
  credits5: number;
  credits60: number;
  errors60: number;
  successes60: number;
  retries60: number;
  activeAccts: number;
  totalAccts: number;
  totalModels: number;
  enabledAccts: number;
  availableAccts: number;
  series: ObserveSeries;
}
export interface HeatmapCell {
  offset: number;
  reqs: number;
  failures: number;
  retries?: number;
  credits?: number;
}
interface AccountHeatmap {
  accountId: string;
  email?: string;
  cells: HeatmapCell[];
}
export interface HeatmapResponse {
  windowMin: number;
  bucketMin?: number;
  nowUnix: number;
  global: AccountHeatmap;
  accounts?: AccountHeatmap[] | null;
  restCount?: number;
}
export interface ModelMixEntry {
  model: string;
  reqs: number;
  retries?: number;
  inTokens: number;
  outTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  credits: number;
  lastUsed: number;
}
export interface ModelMixResponse {
  models: ModelMixEntry[];
}

export interface ObserveError {
  ts: number;
  accountId: string;
  email?: string;
  model?: string;
  status?: number;
  message?: string;
}

export type RequestEndpoint = "claude" | "openai" | "responses";
export type RequestErrorType =
  | "client_closed"
  | "api_key_limit"
  | "overage"
  | "quota"
  | "suspended"
  | "profile"
  | "proxy"
  | "auth"
  | "stream"
  | "no_accounts"
  | "invalid_request"
  | "rate_limit"
  | "timeout"
  | "upstream"
  | "refusal"
  | "unknown";
export const REQUEST_ENDPOINTS: readonly RequestEndpoint[] = ["claude", "openai", "responses"];
export const REQUEST_CLIENTS = [
  "claude-code",
  "codex",
  "opencode",
  "cline",
  "roo-code",
  "kilo-code",
] as const;
export type RequestClient = (typeof REQUEST_CLIENTS)[number];
export const REQUEST_ERROR_TYPES: readonly RequestErrorType[] = [
  "client_closed",
  "api_key_limit",
  "overage",
  "quota",
  "suspended",
  "profile",
  "proxy",
  "auth",
  "stream",
  "no_accounts",
  "invalid_request",
  "rate_limit",
  "timeout",
  "upstream",
  "refusal",
  "unknown",
];
export type RequestSort =
  | "time"
  | "status"
  | "account"
  | "api_key"
  | "model"
  | "tokens"
  | "credits"
  | "duration";

export interface RequestAttemptProxy {
  source?: "account" | "global" | "pool";
  code: string;
  status?: number;
}

export interface RequestAttempt {
  accountId: string;
  email?: string;
  endpoint?: string;
  startMs: number;
  durationMs: number;
  success: boolean;
  status?: number;
  errorType?: RequestErrorType;
  message?: string;
  proxy?: RequestAttemptProxy;
  failover?: boolean;
  midStream?: boolean;
  gaveUp?: boolean;
  skipped?: number;
}

export interface RequestRecord {
  id?: number;
  ts: number;
  accountId: string;
  apiKeyId?: string;
  apiKeyMasked?: string;
  email?: string;
  model: string;
  inTokens: number;
  outTokens: number;
  totalTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  credits: number;
  success: boolean;
  status?: number;
  message?: string;
  endpoint?: RequestEndpoint;
  client?: string;
  durationMs?: number;
  errorType?: RequestErrorType;
  stopReason?: string;
  effort?: string;
  effortSent?: string;
  refusedModel?: string;
  attempts?: RequestAttempt[];
  tries?: number;
  requestId?: string;
  conversationId?: string;
  replayOf?: number;
  hasBody?: boolean;
}
export interface RecentRequestsParams {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: "success" | "failed" | "refused" | "";
  errorType?: string;
  conversation?: string;
  sort?: RequestSort;
  order?: "asc" | "desc";
}
export interface RecentRequestsResponse {
  requests: RequestRecord[];
  total: number;
  page: number;
  pageSize: number;
  sort: RequestSort;
  order: "asc" | "desc";
  persistent: boolean;
}

export interface ApiKey {
  id: string;
  name?: string;
  key?: string;
  keyMasked: string;
  enabled: boolean;
  createdAt: number;
  lastUsedAt?: number;
  tokenLimit?: number;
  creditLimit?: number;
  tokensUsed: number;
  creditsUsed: number;
  requestsCount: number;
  accountIds?: string[];
  callLimit?: number;
  successfulCalls?: number;
  accountTags?: string[];
  allowedModels?: string[];
  rpmLimit?: number;
  expiresAt?: number;
  expired?: boolean;
  routingMode?: ApiKeyRoutingMode;
}
type AccountForecastStatus = "unknown" | "empty" | "idle" | "lasts" | "runs_out";

export interface AccountForecast {
  status: AccountForecastStatus;
  spent: number;
  spanDays: number;
  burnPerDay: number;
  remaining: number;
  resetAt?: number;
  depletesAt?: number;
  leftAtReset: number;
}

export interface AccountForecastResponse {
  nowUnix: number;
  windowDays: number;
  forecasts: Partial<Record<string, AccountForecast>>;
}

export interface AccountCacheUsageResponse {
  accounts: Partial<Record<string, { inTokens: number; cacheReadTokens: number }>>;
}

export type ApiKeyRoutingMode = "inherit" | RoutingMode;
export interface ApiKeyListResponse {
  apiKeys: ApiKey[];
}
export type ApiKeyDetailResponse = ApiKey & { key: string };
export interface ApiKeyCreateRequest {
  name?: string;
  key?: string;
  enabled?: boolean;
  tokenLimit?: number;
  creditLimit?: number;
  accountIds?: string[];
  callLimit?: number;
  accountTags?: string[];
  allowedModels?: string[];
  rpmLimit?: number;
  expiresAt?: number;
  routingMode?: ApiKeyRoutingMode;
}
export interface ApiKeyCreateResponse {
  success: true;
  id: string;
  key: string;
  apiKey: ApiKey;
}
export interface ApiKeyUpdateRequest {
  name?: string;
  key?: string;
  enabled?: boolean;
  tokenLimit?: number;
  creditLimit?: number;
  accountIds?: string[];
  callLimit?: number;
  accountTags?: string[];
  allowedModels?: string[];
  rpmLimit?: number;
  expiresAt?: number;
  routingMode?: ApiKeyRoutingMode;
}
export interface ApiKeyUpdateResponse {
  success: true;
  apiKey: ApiKey;
}
export interface ApiKeyResetUsageResponse {
  success: true;
  apiKey?: ApiKey;
}
export interface ApiKeyRegenerateResponse {
  success: true;
  id: string;
  key: string;
  apiKey: ApiKey;
}

export type RoutingMode = "weighted" | "priority" | "reset_first" | "least_busy";

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface Settings {
  requireApiKey: boolean;
  port: number;
  host: string;
  allowOverUsage: boolean;
  lenientStreamIntegrity: boolean;
  stopRepetition: boolean;
  sessionAffinity: boolean;
  routingMode: RoutingMode;
  accountRpmLimit: number;
  autoContinue: boolean;
  autoContinueMax: number;
  refusalFallbackModel: string;
  structuredToolHistory: boolean;
  usageRefreshIntervalMinutes: number;
  imageResize: boolean;
  imageResizeMaxDimension: number;
  imageResizeMaxKB: number;
  logLevel: LogLevel;
  logLevelFromEnv: boolean;
  adminPasswordFromEnv: boolean;
}
export interface SettingsPatch {
  requireApiKey?: boolean;
  password?: string;
  allowOverUsage?: boolean;
  lenientStreamIntegrity?: boolean;
  stopRepetition?: boolean;
  sessionAffinity?: boolean;
  routingMode?: RoutingMode;
  accountRpmLimit?: number;
  autoContinue?: boolean;
  autoContinueMax?: number;
  refusalFallbackModel?: string;
  structuredToolHistory?: boolean;
  usageRefreshIntervalMinutes?: number;
  imageResize?: boolean;
  imageResizeMaxDimension?: number;
  imageResizeMaxKB?: number;
  logLevel?: LogLevel;
}

export type ThinkingFormat = "reasoning_content" | "thinking" | "think";
export interface ThinkingConfig {
  suffix: string;
  openaiFormat: ThinkingFormat;
  claudeFormat: ThinkingFormat;
}
export type ThinkingConfigUpdate = ThinkingConfig;

export interface ModelMappingRule {
  key: string;
  value: string;
}
export interface ModelMappingsResponse {
  mappings: ModelMappingRule[];
}
export interface ModelMappingsUpdate {
  mappings: ModelMappingRule[];
}

export type PreferredEndpoint = "auto" | "kiro" | "codewhisperer" | "amazonq";
export type ChatApi = "auto" | "responses" | "legacy";
export interface EndpointConfig {
  preferredEndpoint: PreferredEndpoint;
  endpointFallback: boolean;
  chatApi?: ChatApi;
}
export interface EndpointConfigUpdate {
  preferredEndpoint: PreferredEndpoint;
  endpointFallback?: boolean;
  chatApi?: ChatApi;
}

export type ApiDomain = "kiro" | "amazonaws";
export interface UpstreamConfig {
  apiDomain: ApiDomain;
  authRegion: string;
  apiRegion: string;
  apiRegions: string[];
}
export interface UpstreamConfigUpdate {
  apiDomain?: ApiDomain;
  authRegion?: string;
  apiRegion?: string;
}

export interface ProxyConfig {
  proxyURL: string;
}
export type ProxyConfigUpdate = ProxyConfig;

type PromptFilterRuleType = "regex" | "lines-containing" | "contains";
export interface PromptFilterRule {
  id: string;
  name: string;
  type: PromptFilterRuleType;
  match: string;
  replace?: string;
  enabled: boolean;
}
export interface PromptFilterConfig {
  filterClaudeCode: boolean;
  filterEnvNoise: boolean;
  filterStripBoundaries: boolean;
  rules: PromptFilterRule[];
}
export type PromptFilterUpdate = Partial<PromptFilterConfig>;

type BackupKind = "manual" | "scheduled" | "auto" | "pre-restore" | "pre-merge" | (string & {});
export interface BackupEntry {
  id: string;
  createdAt: number;
  kind: BackupKind;
  note?: string;
  file: string;
  size: number;
  sha256: string;
  accountCnt?: number;
  restoredAccountCnt?: number;
  version?: string;
  format?: string;
  includesCredentials?: boolean;
}
export interface BackupListResponse {
  backups: BackupEntry[] | null;
}
export interface BackupCreateRequest {
  kind?: BackupKind;
  note?: string;
}
export interface BackupCreateResponse {
  backup: BackupEntry;
}
export type BackupCadence = "hourly" | "daily" | "weekly";
export interface BackupSchedule {
  enabled?: boolean;
  cadence?: BackupCadence;
  keep?: number;
  lastRun?: number;
  nextRun?: number;
}
export interface BackupScheduleResponse {
  schedule: BackupSchedule;
  pruneError?: string;
}
export interface BackupScheduleUpdate {
  enabled: boolean;
  cadence: BackupCadence;
  keep: number;
}
export interface BackupFile {
  format: "kiro-proxy-backup";
  version: 1;
  createdAt: number;
  config: Record<string, unknown>;
  credentialsLoaded: boolean;
  credentials?: (Record<string, unknown> & { id: string })[];
}

export type HeatmapData = Omit<HeatmapResponse, "accounts"> & { accounts: AccountHeatmap[] };

export type SsoTokenImportResult = Omit<SsoTokenImportResponse, "errors" | "accounts"> & {
  accounts: AddedAccountRef[];
  errors: SsoTokenImportFailure[];
};
