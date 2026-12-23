import type { TFunction, TParams } from "@/lib/i18n";
import { isApiError } from "./errors";
import type { ServerErrorCode } from "./types";

const BACKUP_UNREADABLE = "errors:serverError.backupUnreadable";

/**
 * ApiErrorBody.code -> translation key. The UI words an error by its code alone, so the server
 * can reword its English text without breaking the UI. invalid_cadence and invalid_keep stay
 * unmapped: the schedule form marks the field instead. proxy/error_codes_contract_test.go fails
 * when the server writes a code no UI map or switch handles.
 */
export const SERVER_ERROR_CODES: Readonly<Partial<Record<ServerErrorCode, string>>> = {
  api_key_lockout: "errors:serverError.apiKeyLockout",
  invalid_json: "errors:serverError.invalidJSON",
  unauthorized: "errors:serverError.unauthorized",
  not_found: "errors:serverError.notFound",
  too_many_password_attempts: "errors:serverError.tooManyPasswordAttempts",
  too_many_code_attempts: "errors:serverError.tooManyCodeAttempts",
  too_many_key_attempts: "errors:serverError.tooManyKeyAttempts",
  invalid_usage_range: "errors:serverError.invalidUsageRange",
  invalid_usage_ref: "errors:serverError.invalidUsageRef",
  invalid_tz_offset: "errors:serverError.invalidTzOffset",
  account_not_found: "errors:serverError.accountNotFound",
  api_key_not_found: "errors:serverError.apiKeyNotFound",
  no_account_ids: "errors:serverError.noAccountIds",
  duplicates_changed: "errors:serverError.duplicatesChanged",
  not_overage_capable: "errors:serverError.notOverageCapable",
  overage_failed: "errors:serverError.overageFailed",
  models_refresh_failed: "errors:serverError.modelsRefreshFailed",
  invalid_region: "errors:serverError.invalidRegion",
  start_url_required: "errors:serverError.startUrlRequired",
  bearer_token_required: "errors:serverError.bearerTokenRequired",
  refresh_token_required: "errors:serverError.refreshTokenRequired",
  kiro_api_key_empty: "errors:serverError.kiroApiKeyEmpty",
  kiro_api_key_invalid: "errors:serverError.kiroApiKeyInvalid",
  kiro_api_key_region: "errors:serverError.kiroApiKeyRegion",
  kiro_api_key_region_unsupported: "errors:serverError.kiroApiKeyRegionUnsupported",
  kiro_api_key_duplicate: "errors:serverError.kiroApiKeyDuplicate",
  token_refresh_failed: "errors:serverError.tokenRefreshFailed",
  profile_arn_invalid: "errors:serverError.profileArnInvalid",
  profile_not_available: "errors:serverError.profileNotAvailable",
  profile_verify_failed: "errors:serverError.profileVerifyFailed",
  no_kiro_profile: "errors:serverError.noKiroProfile",
  api_key_account_no_profile: "errors:serverError.apiKeyAccountNoProfile",
  auto_continue_max_range: "errors:serverError.autoContinueMaxRange",
  routing_mode_invalid: "errors:serverError.routingModeInvalid",
  priority_range: "errors:serverError.priorityRange",
  image_resize_dimension_range: "errors:serverError.imageResizeDimensionRange",
  image_resize_size_range: "errors:serverError.imageResizeSizeRange",
  account_rpm_limit_range: "errors:serverError.accountRpmLimitRange",
  usage_refresh_interval_range: "errors:serverError.usageRefreshIntervalRange",
  tag_required: "errors:serverError.tagRequired",
  password_too_short: "errors:serverError.passwordTooShort",
  invalid_endpoint: "errors:serverError.invalidEndpoint",
  invalid_api_domain: "errors:serverError.invalidApiDomain",
  proxy_url_scheme: "errors:serverError.proxyUrlScheme",
  proxy_url_invalid: "errors:serverError.proxyUrlInvalid",
  proxy_password_masked: "errors:serverError.proxyPasswordMasked",
  api_key_empty: "errors:serverError.apiKeyEmpty",
  api_key_exists: "errors:serverError.apiKeyExists",
  api_key_collision: "errors:serverError.apiKeyCollision",
  token_limit_negative: "errors:serverError.tokenLimitNegative",
  credit_limit_negative: "errors:serverError.creditLimitNegative",
  call_limit_negative: "errors:serverError.callLimitNegative",
  api_key_unknown_account: "errors:serverError.apiKeyUnknownAccount",
  api_key_rpm_limit_range: "errors:serverError.apiKeyRpmLimitRange",
  api_key_expiry_invalid: "errors:serverError.apiKeyExpiryInvalid",
  api_key_routing_mode_invalid: "errors:serverError.apiKeyRoutingModeInvalid",
  api_key_too_many_models: "errors:serverError.apiKeyTooManyModels",
  api_key_model_too_long: "errors:serverError.apiKeyModelTooLong",
  api_key_too_many_tags: "errors:serverError.apiKeyTooManyTags",
  alert_no_channels: "errors:serverError.alertNoChannels",
  alert_summary_time_range: "errors:serverError.alertSummaryTimeRange",
  backup_not_found: "errors:serverError.backupNotFound",
  backup_invalid_json: BACKUP_UNREADABLE,
  backup_unsupported_format: BACKUP_UNREADABLE,
  backup_unsupported_version: BACKUP_UNREADABLE,
  backup_schema_mismatch: BACKUP_UNREADABLE,
  backup_upload_failed: "errors:serverError.backupUploadFailed",
  model_mappings_too_many: "errors:serverError.modelMappingsTooMany",
  model_mapping_empty: "errors:serverError.modelMappingEmpty",
  model_mapping_no_source: "errors:serverError.modelMappingNoSource",
  model_mapping_no_target: "errors:serverError.modelMappingNoTarget",
  model_id_too_long: "errors:serverError.modelIdTooLong",
  model_id_invalid_chars: "errors:serverError.modelIdInvalidChars",
  model_mapping_self: "errors:serverError.modelMappingSelf",
  model_mapping_duplicate: "errors:serverError.modelMappingDuplicate",
  model_mapping_chain: "errors:serverError.modelMappingChain",
  sso_register_failed: "errors:serverError.ssoRegisterFailed",
  sso_session_expired: "errors:serverError.ssoSessionExpired",
  sso_timeout: "errors:serverError.ssoTimeout",
  sso_denied: "errors:serverError.ssoDenied",
  sso_check_failed: "errors:serverError.ssoCheckFailed",
  sso_state_mismatch: "errors:serverError.ssoStateMismatch",
  sso_no_code: "errors:serverError.ssoNoCode",
  sso_token_rejected: "errors:serverError.ssoTokenRejected",
  sso_token_flow_failed: "errors:serverError.ssoTokenFlowFailed",
  invalid_callback_url: "errors:serverError.invalidCallbackUrl",
  callback_url_wrong_address: "errors:serverError.callbackUrlWrongAddress",
  kiro_sign_in_failed: "errors:serverError.kiroSignInFailed",
  microsoft_too_many_sessions: "errors:serverError.microsoftTooManySessions",
  microsoft_not_enterprise: "errors:serverError.microsoftNotEnterprise",
  microsoft_canceled: "errors:serverError.microsoftCanceled",
  microsoft_duplicate: "errors:serverError.microsoftDuplicate",
  microsoft_denied: "errors:serverError.microsoftDenied",
  microsoft_token_failed: "errors:serverError.microsoftTokenFailed",
  microsoft_tenant_mismatch: "errors:serverError.microsoftTenantMismatch",
  microsoft_credential_invalid: "errors:serverError.microsoftCredentialInvalid",
  microsoft_profile_unresolved: "errors:serverError.microsoftProfileUnresolved",
  relogin_identity_mismatch: "errors:serverError.reloginIdentityMismatch",
  relogin_pending_not_found: "errors:serverError.reloginPendingNotFound",
  relogin_single_credential: "errors:serverError.reloginSingleCredential",
  relogin_other_account: "errors:serverError.reloginOtherAccount",
  totp_required: "errors:serverError.totpRequired",
  totp_invalid: "errors:serverError.totpInvalid",
  totp_reused: "errors:serverError.totpReused",
  totp_challenge_expired: "errors:serverError.totpChallengeExpired",
  totp_setup_expired: "errors:serverError.totpSetupExpired",
  totp_already_enabled: "errors:serverError.totpAlreadyEnabled",
  totp_not_enabled: "errors:serverError.totpNotEnabled",
  totp_reset_by_env: "errors:serverError.totpResetByEnv",
  totp_proof_required: "errors:serverError.totpProofRequired",
  admin_password_wrong: "errors:serverError.adminPasswordWrong",
  request_not_found: "errors:serverError.requestNotFound",
  request_body_missing: "errors:serverError.requestBodyMissing",
  replay_account_invalid: "errors:serverError.replayAccountInvalid",
  conversation_not_found: "errors:serverError.conversationNotFound",
  weight_range: "errors:serverError.weightRange",
  credit_limit_range: "errors:serverError.creditLimitRange",
  log_retention_range: "errors:serverError.logRetentionRange",
  log_level_invalid: "errors:serverError.logLevelInvalid",
  self_heal_interval_range: "errors:serverError.selfHealIntervalRange",
  self_heal_rounds_range: "errors:serverError.selfHealRoundsRange",
  tunnel_hostname: "errors:serverError.tunnelHostname",
  tunnel_rename_remote: "errors:serverError.tunnelRenameRemote",
  tunnel_logout: "errors:serverError.tunnelLogout",
  alert_channel_invalid: "errors:serverError.alertChannelInvalid",
  alert_channel_not_found: "errors:serverError.alertChannelNotFound",
  batch_action_invalid: "errors:serverError.batchActionInvalid",
  thinking_format_invalid: "errors:serverError.thinkingFormatInvalid",
  update_version: "errors:serverError.updateVersion",
  update_unsupported: "errors:serverError.updateUnsupported",
  update_busy: "errors:serverError.updateBusy",
  update_not_ready: "errors:serverError.updateNotReady",
  account_refresh_failed: "errors:serverError.accountRefreshFailed",
  account_test_failed: "errors:serverError.accountTestFailed",
  models_load_failed: "errors:serverError.modelsLoadFailed",
  profiles_load_failed: "errors:serverError.profilesLoadFailed",
  microsoft_sign_in_failed: "errors:serverError.microsoftSignInFailed",
  save_failed: "errors:serverError.saveFailed",
  internal_error: "errors:serverError.internalError",
  user_key_required: "errors:serverError.userKeyRequired",
  user_key_invalid: "errors:serverError.userKeyInvalid",
  user_session_expired: "errors:serverError.userSessionExpired",
  user_usage_busy: "errors:serverError.userUsageBusy",
};

/**
 * `text` followed by "(Details: …)" for a non-empty `detail`, the upstream text the server
 * passes through as is; `text` alone otherwise.
 */
export function withDetail(text: string, detail: unknown, t: TFunction): string {
  const trimmed = typeof detail === "string" ? detail.trim() : "";
  return trimmed
    ? t("common:text.joinSentences", {
        first: text,
        second: t("errors:serverError.detail", { detail: trimmed }),
      })
    : text;
}

/** The `code` of an ApiError's JSON body, or null. */
export function serverErrorCode(error: unknown): string | null {
  if (!isApiError(error)) return null;
  const body = error.body;
  if (typeof body !== "object" || body === null) return null;
  const code = (body as { code?: unknown }).code;
  return typeof code === "string" && code ? code : null;
}

/**
 * The text for a server code, or null for an unmapped one. The string and number `fields` of
 * the body (or batch row) fill the text's placeholders; a non-empty `detail`, upstream text the
 * server passes through, follows as "(Details: …)".
 */
export function serverCodeMessage(
  code: string | null | undefined,
  fields: object,
  t: TFunction,
): string | null {
  const key = code ? SERVER_ERROR_CODES[code as ServerErrorCode] : undefined;
  if (!key) return null;
  const params: TParams = {};
  for (const [name, value] of Object.entries(fields)) {
    if (typeof value === "string" || typeof value === "number") params[name] = value;
  }
  return withDetail(t(key, params), (fields as { detail?: unknown }).detail, t);
}

/**
 * Fixed English the server stores in data fields rather than in an error: the ban reasons it
 * writes (proxy/account_failover.go banReason*) and the note on the backup saved before the
 * accounts moved to their own table (config/account_rows.go).
 */
const SERVER_DATA_KEYS: ReadonlyMap<string, string> = new Map([
  ["AWS temporarily suspended - unusual user activity detected", "errors:serverText.banSuspended"],
  ["Authentication failed - token invalid or expired", "errors:serverText.banAuthFailed"],
  ["before the accounts moved to their own table", "errors:serverText.backupAccountsMoved"],
]);

/**
 * A text the server stored (a ban reason, a backup note) in the UI language when it is one the
 * server writes itself; anything else, such as a reason from an older version, as is.
 */
export function serverDataText(text: string | undefined, t: TFunction): string {
  const value = (text ?? "").trim();
  const key = SERVER_DATA_KEYS.get(value);
  return key ? t(key) : value;
}

/**
 * User-facing message for any thrown value: the network message for status 0, the translation
 * of a known code, the server message verbatim for an unmapped one, else the fallback.
 */
export function errorMessage(error: unknown, t: TFunction, fallbackKey = "errors:generic"): string {
  if (!isApiError(error)) return t(fallbackKey);
  if (error.status === 0) return t("errors:network");
  const body = typeof error.body === "object" && error.body !== null ? error.body : {};
  const coded = serverCodeMessage(serverErrorCode(error), body, t);
  if (coded) return coded;
  const message = error.serverMessage.trim();
  return message || t(fallbackKey);
}
