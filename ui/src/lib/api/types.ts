// Wire types for the Go admin API (/admin/api/*). Copied from the research TypeScript blocks:
// area-auth-global.md §2, area-accounts.md §2, area-observe-api.md §2 and
// area-settings-backups.md §2, de-duplicated. Names match the research unless noted.

// ---------------------------------------------------------------------------
// Generic
// ---------------------------------------------------------------------------

export interface SuccessResponse {
  success: true;
}

/**
 * Codes the server sends in ApiErrorBody.code (proxy/admin_errors.go, auth/errors.go), next to
 * the English `error`. `detail` is upstream text shown after the translation; other string or
 * number fields fill its placeholders. Batch rows (AccountActionResult) carry the same codes.
 * - api_key_lockout (409): the change would leave requireApiKey on with no enabled key.
 * - unauthorized (401): no admin session (also what the client throws when it has no token);
 *   admin_password_wrong (401 at sign-in, 403 as a signed-in admin's proof): a wrong password.
 * - too_many_password_attempts / too_many_code_attempts / too_many_key_attempts (429): sign-in
 *   guesses past their budget; Retry-After says when to try again.
 * - not_found (404): a path no admin or user API route answers.
 * - invalid_usage_range / invalid_usage_ref / invalid_tz_offset (400): a usage query's range,
 *   breakdown ref or tzOffset is not one the server knows.
 * - routing_mode_invalid / priority_range (400): POST /settings routingMode is not a known mode;
 *   PUT or POST /accounts priority is not an integer 0..999.
 * - backup_not_found (404): unknown backup id.
 * - backup_* (400): an upload or stored backup the restore cannot read (`detail`: why).
 * - invalid_cadence / invalid_keep (400): POST /backups/schedule out of range.
 * - log_retention_range (400): POST /log-retention days outside 0..365.
 * - log_level_invalid (400): POST /settings logLevel is not debug, info, warn or error.
 * - self_heal_interval_range / self_heal_rounds_range (400): POST /account-health out of range.
 * - token_refresh_failed, models_refresh_failed, overage_failed, profile_verify_failed,
 *   kiro_sign_in_failed, microsoft_denied, microsoft_token_failed, microsoft_credential_invalid,
 *   sso_* : `detail` is the upstream reason.
 * - callback_url_wrong_address: `expected` is the callback URL the step needs.
 * - relogin_identity_mismatch (409): the new sign-in is another user; the body is a
 *   ReloginMismatchBody, and the login waits for POST /accounts/{id}/relogin/confirm or /discard.
 * - relogin_other_account (409): the new sign-in is another stored account's user; the body is a
 *   ReloginOtherAccountBody. Nothing waits: `saved` says whether that account took the new tokens.
 * - model_*: also `index`; `model` (duplicate, self, chain) or `max` (too many, ID too long).
 * - save_failed (500): the change could not be stored; internal_error (500): any other failure
 *   inside the server. Both carry the error as `detail`.
 * - account_refresh_failed, account_test_failed, models_load_failed, profiles_load_failed,
 *   microsoft_sign_in_failed, tunnel_logout: `detail` is the upstream reason.
 * - user_key_required (400) / user_key_invalid (401): POST /user/api/session without a key, or
 *   with one that matches no API key; user_session_expired (401): any other /user/api route
 *   without a live user session; user_usage_busy (429): a key past its usage queries for the
 *   minute (proxy/user_api.go).
 */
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

// ---------------------------------------------------------------------------
// Session and first run
// ---------------------------------------------------------------------------

export interface SessionCreateResponse {
  token: string;
  /** ms epoch, about now + 12 h */
  expiresAt: number;
}
/**
 * POST /session with the right password while two-factor sign-in is on: no token yet, a
 * challenge to send back with a code or a recovery code within `expiresAt` (about 5 min).
 */
export interface SessionChallengeResponse {
  twoFactorRequired: true;
  challenge: string;
  expiresAt: number;
}
export interface SessionTicketResponse {
  ticket: string;
  /** ms epoch, about now + 30 s */
  expiresAt: number;
}
export interface FirstRunResponse {
  /** "" when first run is not pending */
  password: string;
}
// 429 on POST /session or any X-Admin-Password call: ApiErrorBody + Retry-After header (seconds).

// ---------------------------------------------------------------------------
// SSE (/admin/api/events)
// ---------------------------------------------------------------------------

/**
 * Events the server emits. The dead `account_updated` / `accounts_refreshed` are dropped.
 * Change events carry the changed row's id as `payload`, or "*" for many (none for settings
 * and stats):
 * - accounts_changed comes from every account write except the per-request stats counters,
 *   background bans included, and when a pool cooldown starts, grows or is cleared.
 * - backup_deleted also fires with "*" whenever a save of an enabled schedule pruned
 *   scheduled backups (not only when `keep` is lowered).
 * - observe_tick comes at most once a second, each time with a new payload: the store's change
 *   counter as a decimal string. It follows a store write, a minute ending while the last 24 h
 *   hold traffic (every window shifts), and a change in the enabled or available account count.
 * - account_heal is self-heal news: "healed:<accounts>", "halted:<rounds>", "recovered" (a
 *   request succeeded after heals) or "resumed" (an admin lifted a halt).
 */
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

// ---------------------------------------------------------------------------
// Stats, status, version, machine id
// ---------------------------------------------------------------------------

/** GET /admin/api/stats and GET /v1/stats */
interface StatsResponse {
  status: "ok";
  version: string;
  accounts: number;
  available: number;
  accountCreditsUsed: number;
  accountCreditsLimit: number;
  /** The proxy's credits in each account's current billing cycle, each capped at its usageCurrent, summed. */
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
  /** seconds */
  uptime: number;
}
/** GET /admin/api/status (what the UI polls) */
export interface StatusResponse extends StatsResponse {
  totalBanned: number;
  todayBanned: number;
  totalExhausted: number;
}

export interface VersionResponse {
  version: string;
  /** The server's runtime.GOOS and GOARCH, which pick its release archive (kiro-proxy-linux-x64, ...). */
  os?: string;
  arch?: string;
  /** The server runs in a container (Docker or Podman). */
  docker?: boolean;
}
export interface MachineIdResponse {
  machineId: string;
}
/** raw.githubusercontent.com/.../version.json */
export interface RemoteVersionJson {
  version: string;
  changelog?: string;
  download?: string;
}

// ---------------------------------------------------------------------------
// Add-account flows (shared)
// ---------------------------------------------------------------------------

export interface AddedAccountRef {
  id: string;
  email: string;
  /** True when the login matched a stored account and updated it instead of adding one. */
  updated?: boolean;
}
export interface AddAccountResponse {
  success: true;
  account: AddedAccountRef;
  /** Set when the request carried reloginAccountId: the account was logged in again in place. */
  relogin?: boolean;
  /** Re-login only: false when no user id or email could be compared. */
  identityVerified?: boolean;
  /** Re-login only: true after a confirmed "Switch user". */
  identityReplaced?: boolean;
}
/** 409 relogin_identity_mismatch; the emails are "" when unknown. */
export interface ReloginMismatchBody {
  success: false;
  error: string;
  code: "relogin_identity_mismatch";
  pendingId: string;
  accountId: string;
  currentEmail: string;
  incomingEmail: string;
  /** seconds the stashed login waits for confirm or discard */
  expiresIn: number;
}
/** 409 relogin_other_account; otherEmail is "" when unknown. */
export interface ReloginOtherAccountBody {
  success: false;
  error: string;
  code: "relogin_other_account";
  accountId: string;
  otherAccountId: string;
  otherEmail: string;
  /** true when the other account took the new sign-in's tokens */
  saved: boolean;
}

// IAM SSO
export interface IamSsoStartRequest {
  startUrl: string;
  region?: string;
  /** Log this existing account in again instead of adding one. */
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

// Microsoft SSO
export interface MicrosoftStartRequest {
  /** Log this existing account in again instead of adding one. */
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
      /** English; `warningCode` (a ServerErrorCode) and `warningDetail` are what the UI shows. */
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

// BuilderID device code
export interface BuilderIdStartRequest {
  region?: string;
  /** Log this existing account in again instead of adding one. */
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

// SSO token (bulk)
export interface SsoTokenImportRequest {
  /** newline-separated */
  bearerToken: string;
  region?: string;
  /** Log this existing account in again; then exactly one token. */
  reloginAccountId?: string;
}
/** One token that could not be imported: English `error`, and the `code` and `detail` the UI shows. */
export interface SsoTokenImportFailure {
  error: string;
  code: ServerErrorCode;
  detail?: string;
}
/** A batch answer even when every token failed; `errors` has one row per failed token. */
export interface SsoTokenImportResponse {
  success: true;
  accounts: AddedAccountRef[] | null;
  errors: SsoTokenImportFailure[] | null;
}
/** /auth/sso-token with reloginAccountId answers like the other re-logins. */
export type SsoTokenReloginResponse = AddAccountResponse;

// Credentials import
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
  /** Normalized and clamped by the server, like PUT /accounts/{id}. */
  notes?: string;
  tags?: string[];
  /** 0 or absent is no limit; a stored one wins. */
  creditLimit?: number;
  userId?: string;
  profileArn?: string;
  tokenEndpoint?: string;
  issuerUrl?: string;
  scopes?: string;
  /** Log this existing account in again instead of adding one. */
  reloginAccountId?: string;
}
export type CredentialsImportResponse = AddAccountResponse;

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------

// `(string & {})` keeps the known values in autocomplete while accepting any server string.
type BanStatus = "" | "ACTIVE" | "BANNED" | "SUSPENDED" | (string & {});
/** Compare case-insensitively. */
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

/** Element of GET /accounts */
export interface Account {
  id: string;
  /** may be "" -> UI shows id.slice(0, 12) + '...' */
  email: string;
  userId: string;
  nickname: string;
  /** The operator's free text, up to 2000 characters; "" when none. */
  notes: string;
  /** Up to 10 labels of up to 24 characters, unique ignoring case; [] when none. */
  tags: string[];
  authMethod: AuthMethod;
  /** e.g. "Enterprise", "BuilderId", "Google", "Github", "APIKey", "Microsoft..." */
  provider: string;
  /** OAuth/OIDC region */
  region: string;
  profileArn: string;
  profileArnPinned: boolean;
  /** data-plane region (derived) */
  activeRegion: string;
  enabled: boolean;
  silent: boolean;
  silentReason: string;
  /** unix s */
  silentTime: number;
  banStatus: BanStatus;
  banReason: string;
  /** unix s */
  banTime: number;
  /** unix s; 0 = none/never (api_key) */
  expiresAt: number;
  hasToken: boolean;
  machineId: string;
  /** 0 = unset (effective weight 1) */
  weight: number;
  /** 0..999, higher first (default 0); only used in the priority routing mode */
  priority: number;
  /** The admin's cap on the plan credits used per quota period; 0 = none. */
  creditLimit: number;
  /** Held out of rotation by creditLimit; counts spend the last usage refresh does not show yet. */
  creditLimitHit: boolean;
  overageStatus: OverageStatus;
  /** 'NOT_OVERAGE_CAPABLE' | 'OVERAGE_CAPABLE' | '' */
  overageCapability: string;
  /** USD */
  overageCap: number;
  /** USD */
  overageRate: number;
  /** USD */
  currentOverages: number;
  /** unix s */
  overageCheckedAt: number;
  proxyURL: string;
  /** e.g. Q_DEVELOPER_STANDALONE_PRO / _POWER / _PRO_PLUS / FREE */
  subscriptionType: string;
  subscriptionTitle: string;
  daysRemaining: number;
  usageCurrent: number;
  usageLimit: number;
  /** FRACTION 0..1 */
  usagePercent: number;
  nextResetDate: string;
  /** unix s: the exact reset moment when Kiro gave one; 0 or omitted otherwise */
  nextResetAt?: number;
  /** unix s */
  lastRefresh: number;
  trialUsageCurrent: number;
  trialUsageLimit: number;
  /** FRACTION 0..1 */
  trialUsagePercent: number;
  /** 'ACTIVE' | ... */
  trialStatus: string;
  /** unix s */
  trialExpiresAt: number;
  // runtime stats from the pool
  requestCount: number;
  errorCount: number;
  totalTokens: number;
  totalCredits: number;
  /** unix s */
  lastUsed: number;
}

/** One view of the accounts list (proxy/account_list.go); an absent filter matches every account. */
export interface AccountListParams {
  /** In the email, nickname, notes and tags, ignoring case. */
  search?: string;
  /** A row status, or "attention" for every one that needs a look. */
  status?: string;
  plan?: string;
  auth?: string;
  region?: string;
  enabled?: "on" | "off";
  tag?: string;
  /** default: the order the accounts were added in */
  sort?: string;
  order?: "asc" | "desc";
}

export interface AccountsPageParams extends AccountListParams {
  /** >= 1, default 1; past the end it is the last page */
  page?: number;
  /** default 25, clamp 200 */
  pageSize?: number;
}

/** A value a filter offers, and how many of all the accounts have it. */
export interface AccountFilterOption {
  value: string;
  /** The account's own text, for a value the UI has no name for. */
  label: string;
  count: number;
}

export interface AccountsPage {
  accounts: Account[];
  /** Accounts that match, on every page. */
  total: number;
  page: number;
  pageSize: number;
  /** Every account, whatever the filters. */
  allAccounts: number;
  /** Accounts the pool may pick: on, not silenced and not held back. */
  inRotation: number;
  filters: Record<"status" | "plan" | "auth" | "region" | "enabled" | "tag", AccountFilterOption[]>;
}

/** An account as a selection needs it: its name, and the ban a batch Enable leaves alone. */
export type AccountRef = Pick<Account, "id" | "email" | "banStatus">;

/** GET /accounts/{id}/full */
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

/** PUT /accounts/{id} */
export interface UpdateAccountRequest {
  enabled?: boolean;
  nickname?: string;
  machineId?: string;
  weight?: number;
  /** integer 0..999; anything else is 400 priority_range */
  priority?: number;
  /** 0 or more credits, 0 = no limit; anything else is 400 credit_limit_range */
  creditLimit?: number;
  proxyURL?: string;
  silent?: boolean;
  silentReason?: string;
  /** Replaces the notes; "" clears them. Left out, they stay. */
  notes?: string;
  /** Replaces the tags; [] clears them. Left out, they stay. */
  tags?: string[];
}

/** POST /accounts/batch */
export type BatchAction = "enable" | "disable" | "refresh" | "refreshModels" | "delete";
/** Adds or removes one tag on every selected account; answers like enable and disable. */
export type BatchTagAction = "addTag" | "removeTag";
export type BatchAccountsRequest =
  | { ids: string[]; action: BatchAction }
  | { ids: string[]; action: BatchTagAction; tag: string };
/**
 * One requested id's outcome, in request order (duplicates dropped). `status` is "not_found"
 * for an unknown id, and "suspended" (with ok:true) when a refresh found the account suspended
 * and marked it. `error` is English; `code` and `detail`, when sent, are what the UI shows.
 */
export interface AccountActionResult {
  id: string;
  ok: boolean;
  error?: string;
  code?: ServerErrorCode;
  detail?: string;
  /** "tag_limit": an addTag row whose account already has the most tags. */
  status?: "not_found" | "suspended" | "tag_limit";
}
export interface BatchEnableDisableResponse {
  success: true;
  /** accounts saved; unknown ids are not counted */
  count: number;
  /** unknown ids plus save failures */
  failed: number;
  results: AccountActionResult[];
}
export interface BatchRefreshResponse {
  success: true;
  refreshed: number;
  /** marked suspended instead of refreshed */
  suspended: number;
  failed: number;
  results: AccountActionResult[];
}
export interface BatchRefreshModelsResponse {
  success: true;
  /** accounts whose model list was refreshed */
  refreshed: number;
  failed: number;
  /** distinct models cached across all accounts afterwards */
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

/** POST /accounts/{id}/refresh. PascalCase: the Go struct has no json tags. */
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
}
export type RefreshAccountResponse =
  | { success: true; info: AccountInfo }
  | { success: true; message: "Account status updated"; info?: undefined };

/** POST /accounts/{id}/test */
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
  /** percent */
  contextUsage: number;
}

// Models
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
/** POST /accounts/models/refresh: one sweep over every enabled account. */
export interface RefreshAllModelsResponse {
  success: true;
  /** enabled accounts the sweep visited */
  accounts: number;
  /** accounts whose model list was refreshed */
  refreshed: number;
  failed: number;
  /** distinct models cached afterwards */
  models: number;
  results: AccountActionResult[];
}

// Overage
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

// Profiles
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

// ---------------------------------------------------------------------------
// Export (POST /admin/api/export)
// ---------------------------------------------------------------------------

interface ExportCredentials {
  accessToken: string;
  csrfToken: string;
  refreshToken: string;
  kiroApiKey?: string;
  clientId?: string;
  clientSecret?: string;
  region?: string;
  /** ms */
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
  /** lastUpdated in ms */
  usage: { current: number; limit: number; percentUsed: number; lastUpdated: number };
  /** Tag ids; this server's ids are the tag names (see ExportData.tags). */
  creditLimit?: number;
  tags: string[];
  status: "active";
  /** ms */
  createdAt: number;
  /** ms */
  lastUsedAt: number;
}
/** Export file body. Research also calls it `ExportResponse`. */
export interface ExportData {
  version: string;
  /** ms */
  exportedAt: number;
  accounts: ExportAccount[];
  groups: unknown[];
  /** Every tag in the file as {id, name}; Kiro Account Manager files use UUID ids. */
  tags: unknown[];
}

// ---------------------------------------------------------------------------
// Observe
// ---------------------------------------------------------------------------

/**
 * Per-minute values for the last 30 minutes, oldest first; the last entry is the current,
 * partial minute. Taken from the global ring.
 */
interface ObserveSeries {
  /** client requests per minute */
  rpm: number[];
  /** failed / requests per minute, 0..1 (0 for an empty minute) */
  errRate: number[];
  /** input tokens per minute */
  inTpm: number[];
  /** output tokens per minute */
  outTpm: number[];
  credits: number[];
}

/**
 * GET /admin/api/observe/overview. Request counts are final client requests, the rows the
 * request log keeps; `retries60` counts failed upstream attempts. The rings are rebuilt from
 * SQLite on start, so the windows survive a restart.
 */
export interface ObserveOverview {
  /** unix s, process start or last stats reset */
  startedAt: number;
  /** unix s */
  nowUnix: number;
  /** requests in the current partial minute */
  rpm1: number;
  /** requests/min over the last 5 buckets */
  rpm5Avg: number;
  /** 0..1 ratio */
  errRate5: number;
  inTpm5: number;
  outTpm5: number;
  credits5: number;
  credits60: number;
  /** failed client requests in the last hour */
  errors60: number;
  successes60: number;
  /** failed upstream attempts in the last hour (a request that failed over twice adds 2) */
  retries60: number;
  /** accounts with requests in the last 5 minutes */
  activeAccts: number;
  /** accounts with traffic rings, not configured accounts */
  totalAccts: number;
  totalModels: number;
  /** configured accounts that are enabled */
  enabledAccts: number;
  /** enabled accounts that are not banned, suspended or over their limit (unless overage or over-usage is allowed) */
  availableAccts: number;
  series: ObserveSeries;
}
export interface HeatmapCell {
  /** 0 = current minute (or bucket), N = N minutes (buckets) ago */
  offset: number;
  /** final client requests, success or failure */
  reqs: number;
  /** final client requests that failed */
  failures: number;
  /** failed upstream attempts; omitted when 0 */
  retries?: number;
  /** omitted when 0 */
  credits?: number;
}
interface AccountHeatmap {
  /** "_global_" for the global row */
  accountId: string;
  /** never set on global; omitted if the account is missing */
  email?: string;
  /** one per bucket, offset 0 first; with sparse=1 on the wire, empty cells are left out */
  cells: HeatmapCell[];
}
/**
 * GET /admin/api/observe/account-heatmap?windowMin=&bucketMin=&scope=&top=&sparse=
 * Without the optional params the response is dense, per minute and lists every account.
 */
export interface HeatmapResponse {
  /** 1..1440 */
  windowMin: number;
  /** minutes per cell, 1 unless bucketMin was sent (older servers omit it) */
  bucketMin?: number;
  nowUnix: number;
  global: AccountHeatmap;
  /** left out with scope=global or when no account has traffic (older servers send null) */
  accounts?: AccountHeatmap[] | null;
  /** with top=N: busy accounts beyond the N returned */
  restCount?: number;
}
export interface ModelMixEntry {
  model: string;
  /** final client requests since the last stats reset */
  reqs: number;
  /** failed upstream attempts for this model (older servers omit it) */
  retries?: number;
  inTokens: number;
  outTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  credits: number;
  /** unix s */
  lastUsed: number;
}
/** sorted by credits desc */
export interface ModelMixResponse {
  models: ModelMixEntry[];
}

export interface ObserveError {
  /** unix s */
  ts: number;
  accountId: string;
  email?: string;
  model?: string;
  status?: number;
  /** <= 240 chars */
  message?: string;
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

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
/** Every RequestEndpoint, for checking a server value; the Requests page and the user panel share it. */
export const REQUEST_ENDPOINTS: readonly RequestEndpoint[] = ["claude", "openai", "responses"];
/**
 * The coding tools the server tells apart by their User-Agent (proxy/request_client.go). A
 * request from anything else has no client, and the table names its endpoint instead.
 */
export const REQUEST_CLIENTS = [
  "claude-code",
  "codex",
  "opencode",
  "cline",
  "roo-code",
  "kilo-code",
] as const;
export type RequestClient = (typeof REQUEST_CLIENTS)[number];
/** Every RequestErrorType, in the Requests page's order; a value outside it reads as "unknown". */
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

/**
 * How a try failed at an outbound proxy before it reached Kiro (errorType "proxy"). `code` is the
 * server's failure kind: connect, timeout, dns, tls, auth, auth_required, tunnel, socks or
 * no_healthy. `status` is the proxy's answer to CONNECT when it refused one. `source` is absent
 * on rows logged before it.
 */
export interface RequestAttemptProxy {
  source?: "account" | "global" | "pool";
  code: string;
  status?: number;
}

/** One upstream try of a request, oldest first in RequestRecord.attempts. */
export interface RequestAttempt {
  accountId: string;
  email?: string;
  /** Kiro endpoint name ("Kiro IDE"), "web_search" for an MCP search, absent before Kiro was reached */
  endpoint?: string;
  /** ms after the request arrived */
  startMs: number;
  durationMs: number;
  success: boolean;
  /** only when !success */
  status?: number;
  errorType?: RequestErrorType;
  /** <= 200 bytes */
  message?: string;
  /** a failure at an outbound proxy; the UI words it from this, not from message */
  proxy?: RequestAttemptProxy;
  /** failed, and the next attempt ran on another account */
  failover?: boolean;
  /** failed after the upstream stream had sent output */
  midStream?: boolean;
  /** failed, and its job stopped trying (a web search query): the next attempt is other work */
  gaveUp?: boolean;
  /** on the last attempt only: attempts dropped before it by the 10-attempt cap */
  skipped?: number;
}

export interface RequestRecord {
  /** only when persistent */
  id?: number;
  /** unix s */
  ts: number;
  /** may be "" (auth failures before routing) */
  accountId: string;
  apiKeyId?: string;
  apiKeyMasked?: string;
  email?: string;
  /** may be "" */
  model: string;
  inTokens: number;
  outTokens: number;
  /** in + out (cache is a subset of in) */
  totalTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  credits: number;
  success: boolean;
  status?: number;
  /** <= 500 chars */
  message?: string;
  endpoint?: RequestEndpoint;
  /**
   * The coding tool that sent it, from its User-Agent; absent when none the server knows (and on
   * rows logged before clients were). An id this UI does not know reads as absent.
   */
  client?: string;
  durationMs?: number;
  /** only when !success */
  errorType?: RequestErrorType;
  /**
   * Why the reply ended, in Anthropic's names ("end_turn", "tool_use", "refusal") or as Kiro
   * wrote it when the server knows no name; absent when Kiro gave none, and on older rows.
   */
  stopReason?: string;
  /** The reasoning effort the client asked for */
  effort?: string;
  /** The level Kiro got: the nearest one the model has; absent for a model without levels */
  effortSent?: string;
  /** The model the client asked for, when it refused and `model`, the fallback, answered */
  refusedModel?: string;
  /** upstream attempts in order; absent on rows logged before the chain existed */
  attempts?: RequestAttempt[];
  /**
   * How many upstream attempts the request took, where the attempts themselves are not sent (a
   * key holder's own rows); 0 when it was refused before any. The admin rows carry `attempts`.
   */
  tries?: number;
  /** "req_" + 24 hex, the {request_id} the client got; absent on rows logged before it */
  requestId?: string;
  /** The conversation the request belongs to (the session affinity key); absent before routing */
  conversationId?: string;
  /** The logged request an admin replayed to make this one */
  replayOf?: number;
  /** The body was kept (30 days, up to 2 MiB), so the request can be replayed */
  hasBody?: boolean;
}
export interface RecentRequestsParams {
  /** >= 1, default 1 */
  page?: number;
  /** default 25, clamp 200 (alias: limit) */
  pageSize?: number;
  search?: string;
  status?: "success" | "failed" | "refused" | "";
  /** Only failed rows of this error type (a search that names a type by its label). */
  errorType?: string;
  /** Only the turns of one conversation. */
  conversation?: string;
  /** default 'time' */
  sort?: RequestSort;
  /** default 'desc' */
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

// ---------------------------------------------------------------------------
// API keys
// ---------------------------------------------------------------------------

/** apiKeyView */
export interface ApiKey {
  id: string;
  name?: string;
  /** ONLY on GET /api-keys/{id} */
  key?: string;
  keyMasked: string;
  enabled: boolean;
  /** unix s */
  createdAt: number;
  /** unix s, omitted when 0 */
  lastUsedAt?: number;
  /** int, omitted/0 = unlimited */
  tokenLimit?: number;
  /** omitted/0 = unlimited */
  creditLimit?: number;
  tokensUsed: number;
  creditsUsed: number;
  requestsCount: number;
  /** Accounts the key may use; empty or omitted = every account. Ids of deleted accounts stay. */
  accountIds?: string[];
  /** int, omitted/0 = unlimited */
  callLimit?: number;
  /** Requests that finished OK; model lists and token counts do not count. */
  successfulCalls?: number;
  /** Accounts carrying one of these tags join `accountIds` (case-insensitive). Always an array. */
  accountTags?: string[];
  /**
   * Models the key may call, matched against the model a request resolves to (thinking suffix
   * and model mappings applied), case-insensitive. Empty or omitted = every model.
   */
  allowedModels?: string[];
  /** Requests per minute; omitted/0 = unlimited. */
  rpmLimit?: number;
  /** unix s; omitted/0 = never. */
  expiresAt?: number;
  /** true once `expiresAt` has passed: clients get 401. */
  expired?: boolean;
  /** "inherit" follows the global routing mode. */
  routingMode?: ApiKeyRoutingMode;
}
/**
 * An account's credit forecast. `unknown`: no limit or reset date known (or a reset date already
 * past); `empty`: no credits left; `idle`: nothing spent in the window; `lasts`: at the current
 * rate the credits last until they reset; `runs_out`: they run out before.
 */
type AccountForecastStatus = "unknown" | "empty" | "idle" | "lasts" | "runs_out";

export interface AccountForecast {
  status: AccountForecastStatus;
  /** credits spent in the window */
  spent: number;
  /** days `spent` averages over: the window, less for an account first used inside it, >= 1 */
  spanDays: number;
  burnPerDay: number;
  /** credits left now, counting spend since the last usage refresh; 0 when the limit is unknown */
  remaining: number;
  /** unix s: when the credits reset; omitted when unknown */
  resetAt?: number;
  /** unix s: when they run out at `burnPerDay`; omitted when nothing is spent */
  depletesAt?: number;
  /** credits expected to be left unused at the reset */
  leftAtReset: number;
}

/** GET /accounts/forecast */
export interface AccountForecastResponse {
  nowUnix: number;
  /** 7 */
  windowDays: number;
  forecasts: Record<string, AccountForecast>;
}

/** GET /accounts/cache-usage: each account's lifetime input and how much of it the cache served. */
export interface AccountCacheUsageResponse {
  /** An account missing here has no cache counts at all: no data, not 0 %. */
  accounts: Record<string, { inTokens: number; cacheReadTokens: number }>;
}

/** A key's routing mode: its own, or the global one. */
export type ApiKeyRoutingMode = "inherit" | RoutingMode;
export interface ApiKeyListResponse {
  apiKeys: ApiKey[];
}
export type ApiKeyDetailResponse = ApiKey & { key: string };
export interface ApiKeyCreateRequest {
  name?: string;
  /** blank => server generates sk-<64 hex> */
  key?: string;
  /** default true */
  enabled?: boolean;
  /** int >= 0 */
  tokenLimit?: number;
  /** >= 0 */
  creditLimit?: number;
  /** [] or omitted = every account; 400 `api_key_unknown_account` for an id no account has */
  accountIds?: string[];
  /** int >= 0 */
  callLimit?: number;
  /** at most 10 */
  accountTags?: string[];
  /** at most 50, each up to 128 characters */
  allowedModels?: string[];
  /** int 0..10000 */
  rpmLimit?: number;
  /** unix s; 0 = never */
  expiresAt?: number;
  routingMode?: ApiKeyRoutingMode;
}
export interface ApiKeyCreateResponse {
  success: true;
  id: string;
  /** full secret; GET /api-keys/{id} also returns it later */
  key: string;
  apiKey: ApiKey;
}
export interface ApiKeyUpdateRequest {
  name?: string;
  /** "" or omitted keeps the current key */
  key?: string;
  enabled?: boolean;
  tokenLimit?: number;
  creditLimit?: number;
  /** Replaces the list; [] = every account. Omitted keeps it. */
  accountIds?: string[];
  callLimit?: number;
  /** Replaces the list; [] clears it. Omitted keeps it. */
  accountTags?: string[];
  /** Replaces the list; [] = every model. Omitted keeps it. */
  allowedModels?: string[];
  rpmLimit?: number;
  /** 0 removes the expiry. */
  expiresAt?: number;
  routingMode?: ApiKeyRoutingMode;
}
export interface ApiKeyUpdateResponse {
  success: true;
  apiKey: ApiKey;
}
export type ApiKeyResetUsageResponse = { success: true; apiKey?: ApiKey };
/** POST /api-keys/{id}/regenerate: the new secret once; id, limits and usage stay. */
export interface ApiKeyRegenerateResponse {
  success: true;
  id: string;
  key: string;
  apiKey: ApiKey;
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

/**
 * How the pool picks the account for a new request: `weighted` round-robin (the default),
 * `priority`, the available account with the highest Account.priority, `reset_first`, the
 * available account with credits left whose credits reset soonest (ties: more credits left), or
 * `least_busy`, the available account with the fewest requests running for its weight.
 */
export type RoutingMode = "weighted" | "priority" | "reset_first" | "least_busy";

/** How much the server writes to its own log; `info` is the default. */
export type LogLevel = "debug" | "info" | "warn" | "error";

export interface Settings {
  requireApiKey: boolean;
  /** read-only */
  port: number;
  /** read-only */
  host: string;
  allowOverUsage: boolean;
  lenientStreamIntegrity: boolean;
  /** A reply that only repeats itself is ended. */
  stopRepetition: boolean;
  /** default true */
  sessionAffinity: boolean;
  /** default weighted */
  routingMode: RoutingMode;
  /** requests one account may start per minute; 0 (default) = no limit */
  accountRpmLimit: number;
  autoContinue: boolean;
  /** 1..10, default 3 */
  autoContinueMax: number;
  /** the model that answers a turn the requested one refused; "" (default) = off */
  refusalFallbackModel: string;
  /** default true */
  structuredToolHistory: boolean;
  /** minutes between background usage sweeps: 0 = off, else 5..1440; default 30 */
  usageRefreshIntervalMinutes: number;
  /** default true */
  imageResize: boolean;
  /** longest side in px, 256..4096, default 1568 */
  imageResizeMaxDimension: number;
  /** decoded file size in KB, 50..4096, default 400 */
  imageResizeMaxKB: number;
  /** the level in effect now; applies at once and is kept for the next start */
  logLevel: LogLevel;
  /** read-only: LOG_LEVEL is set, so it picks the level again at each start */
  logLevelFromEnv: boolean;
  /** read-only: ADMIN_PASSWORD is set, so its password comes back at each start */
  adminPasswordFromEnv: boolean;
}
export interface SettingsPatch {
  requireApiKey?: boolean;
  /** >= 8 runes; empty string ignored by the server */
  password?: string;
  allowOverUsage?: boolean;
  lenientStreamIntegrity?: boolean;
  stopRepetition?: boolean;
  sessionAffinity?: boolean;
  routingMode?: RoutingMode;
  /** integer 0..1000; 0 turns the limit off */
  accountRpmLimit?: number;
  autoContinue?: boolean;
  /** integer 1..10 */
  autoContinueMax?: number;
  /** "" turns the fallback off */
  refusalFallbackModel?: string;
  structuredToolHistory?: boolean;
  /** integer: 0 (off) or 5..1440 */
  usageRefreshIntervalMinutes?: number;
  imageResize?: boolean;
  /** integer 256..4096 */
  imageResizeMaxDimension?: number;
  /** integer 50..4096 */
  imageResizeMaxKB?: number;
  logLevel?: LogLevel;
}

export type ThinkingFormat = "reasoning_content" | "thinking" | "think";
export interface ThinkingConfig {
  /** default '-thinking' */
  suffix: string;
  /** default 'reasoning_content' */
  openaiFormat: ThinkingFormat;
  /** default 'thinking' (the UI offers only 'thinking' | 'think') */
  claudeFormat: ThinkingFormat;
}
/** all three fields are written on every call */
export type ThinkingConfigUpdate = ThinkingConfig;

export interface ModelMappingRule {
  key: string;
  value: string;
}
export interface ModelMappingsResponse {
  mappings: ModelMappingRule[];
  defaults: ModelMappingRule[];
}
export interface ModelMappingsUpdate {
  mappings: ModelMappingRule[];
}

export type PreferredEndpoint = "auto" | "kiro" | "codewhisperer" | "amazonq";
/**
 * Kiro's chat API: auto follows Kiro's per-account experiment flag, responses sends every
 * account to CreateResponse (/v1/responses), legacy keeps every account on
 * generateAssistantResponse.
 */
export type ChatApi = "auto" | "responses" | "legacy";
export interface EndpointConfig {
  preferredEndpoint: PreferredEndpoint;
  endpointFallback: boolean;
  /** Absent from servers older than the setting, which always follow the old API. */
  chatApi?: ChatApi;
}
export interface EndpointConfigUpdate {
  preferredEndpoint: PreferredEndpoint;
  endpointFallback?: boolean;
  chatApi?: ChatApi;
}

/**
 * Where calls to Kiro go: kiro.dev (runtime.{region} for chat and web search, management.{region}
 * for account calls), the default, or q.{region}.amazonaws.com.
 */
export type ApiDomain = "kiro" | "amazonaws";
/** GET /upstream. An empty region means no override. */
export interface UpstreamConfig {
  apiDomain: ApiDomain;
  /** OIDC refresh region for every account; '' = each account's own region */
  authRegion: string;
  /** data-plane region for every account; '' = each account's profile region */
  apiRegion: string;
  /** the regions apiRegion may take */
  apiRegions: string[];
}
/** POST /upstream, patch semantics: an omitted field keeps its value, '' clears a region. */
export interface UpstreamConfigUpdate {
  apiDomain?: ApiDomain;
  authRegion?: string;
  apiRegion?: string;
}

/** '' | http(s)://[u[:p]@]host:port | socks5(h)://... */
export interface ProxyConfig {
  proxyURL: string;
}
export type ProxyConfigUpdate = ProxyConfig;

type PromptFilterRuleType = "regex" | "lines-containing" | "contains";
export interface PromptFilterRule {
  /** the UI generates 'rule-' + Date.now() */
  id: string;
  name: string;
  /** the UI emits 'regex' | 'lines-containing' */
  type: PromptFilterRuleType;
  match: string;
  /** regex only; '' = remove matches */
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

// ---------------------------------------------------------------------------
// Backups
// ---------------------------------------------------------------------------

type BackupKind = "manual" | "scheduled" | "auto" | "pre-restore" | "pre-merge" | (string & {});
export interface BackupEntry {
  id: string;
  /** unix seconds */
  createdAt: number;
  kind: BackupKind;
  note?: string;
  file: string;
  size: number;
  sha256: string;
  /** omitted when 0 */
  accountCnt?: number;
  /** pre-restore rows only */
  restoredAccountCnt?: number;
  version?: string;
  format?: string;
  includesCredentials?: boolean;
}
/** backups is null when empty */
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
  /** omitted when false */
  enabled?: boolean;
  /** omitted when unset */
  cadence?: BackupCadence;
  /**
   * The keep the server applies: 50 when never set, and a legacy value above 200 as stored.
   * Older servers omit it when unset; read that as 50 too.
   */
  keep?: number;
  /** unix seconds, read-only */
  lastRun?: number;
  /**
   * unix seconds, read-only: when the scheduler takes the next backup, max(lastRun + cadence,
   * now) rounded up to its 5-minute tick. Omitted while disabled.
   */
  nextRun?: number;
}
/** GET and POST /backups/schedule */
export interface BackupScheduleResponse {
  schedule: BackupSchedule;
  /**
   * POST only, on a 200: the schedule was saved, but pruning old scheduled backups failed. The
   * next save of an enabled schedule, or its next run, retries the prune.
   */
  pruneError?: string;
}
/**
 * 400 unless cadence is hourly|daily|weekly and keep is 1..200, or equals the stored keep (a
 * legacy value above 200 sent back unchanged). Saving an enabled schedule prunes at once; a
 * disabled one never prunes.
 */
export interface BackupScheduleUpdate {
  enabled: boolean;
  cadence: BackupCadence;
  keep: number;
}
/** Restore upload: multipart/form-data with field "file", or a raw JSON body. */
export interface BackupFile {
  format: "kiro-proxy-backup";
  version: 1;
  createdAt: number;
  /** full config.Config (accounts, password, port, host, ...) */
  config: Record<string, unknown>;
  credentialsLoaded: boolean;
  credentials?: Array<Record<string, unknown> & { id: string }>;
}

// ---------------------------------------------------------------------------
// Normalized types (what the endpoint functions return after cleaning the wire shape)
// ---------------------------------------------------------------------------

/**
 * HeatmapResponse with `accounts` always an array and every row dense: one cell per bucket,
 * offset 0 first, even when the wire was sparse. getAccountHeatmap always sets `bucketMin`.
 */
export type HeatmapData = Omit<HeatmapResponse, "accounts"> & { accounts: AccountHeatmap[] };

/** SsoTokenImportResponse with `errors` never null. */
export type SsoTokenImportResult = Omit<SsoTokenImportResponse, "errors" | "accounts"> & {
  accounts: AddedAccountRef[];
  errors: SsoTokenImportFailure[];
};
