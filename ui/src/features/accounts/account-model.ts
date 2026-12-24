import { serverCodeMessage } from "@/lib/api/server-errors";
import type {
  Account,
  AccountActionResult,
  AccountBonus,
  AccountFilterOption,
  AccountFull,
  ExportData,
  ModelInfo,
} from "@/lib/api/types";
import {
  belowStep,
  compareText,
  dateTimeFormat,
  EMPTY,
  formatDuration,
  numberFormat,
  roundsToZero,
} from "@/lib/format";
import { joinList, type Lang, type TFunction } from "@/lib/i18n";
import {
  ACCOUNT_STATUSES,
  type AccountStatus,
  type AccountStatusFilter,
  type AccountsSearch,
} from "@/routes/-search";

const DAY_MS = 86_400_000;

type SubscriptionTier = "power" | "proMax" | "proPlus" | "pro" | "free";

// Order matters: PRO is a substring of the more specific plan types.
export function subscriptionTier(type: string): SubscriptionTier | null {
  const upper = type.toUpperCase();
  if (upper.includes("POWER")) return "power";
  if (upper.includes("PRO_PLUS") || upper.includes("PROPLUS")) return "proPlus";
  if (upper.includes("PRO_MAX") || upper.includes("PROMAX")) return "proMax";
  if (upper.includes("PRO")) return "pro";
  if (upper.includes("FREE") || upper === "") return "free";
  return null;
}

export function subscriptionLabel(type: string, t: TFunction): string {
  const tier = subscriptionTier(type);
  return tier ? t(`subscription.${tier}`) : type;
}

const AUTH_KEYS: Readonly<Record<string, string>> = {
  idc: "auth.enterprise",
  enterprise: "auth.enterprise",
  external_idp: "auth.microsoft",
  azuread: "auth.microsoft",
  apikey: "auth.apiKey",
  api_key: "auth.apiKey",
  social: "auth.social",
  builderid: "auth.builderId",
  github: "auth.github",
  google: "auth.google",
};

export function formatAuthMethod(value: string, t: TFunction): string {
  if (!value) return EMPTY;
  const key = AUTH_KEYS[value.toLowerCase()];
  return key ? t(key) : value;
}

export function authLabel(account: Pick<Account, "provider" | "authMethod">, t: TFunction): string {
  return formatAuthMethod(account.provider || account.authMethod, t);
}

export function isApiKeyAccount(account: Pick<Account, "authMethod">): boolean {
  return account.authMethod.toLowerCase() === "api_key";
}

// Only OIDC refresh reads the region override (auth/auth_region.go usesOIDCRefresh).
export function refreshesThroughOidc(account: Pick<Account, "authMethod">): boolean {
  const method = account.authMethod.toLowerCase();
  return method !== "social" && method !== "external_idp" && !isApiKeyAccount(account);
}

// The server writes this for admin or pool switch-off; it is not a ban.
const DISABLED_BAN_STATUS = "DISABLED";

export function isHeld(account: Pick<Account, "banStatus">): boolean {
  return Boolean(account.banStatus) && account.banStatus !== "ACTIVE";
}

export function inRotation(account: Pick<Account, "enabled" | "silent" | "banStatus">): boolean {
  return account.enabled && !account.silent && !isHeld(account);
}

export function isBanned(account: Pick<Account, "banStatus">): boolean {
  return isHeld(account) && account.banStatus !== DISABLED_BAN_STATUS;
}

const BAN_REASON_SUSPENDED = "AWS temporarily suspended - unusual user activity detected";
export const BAN_REASON_AUTH_FAILED = "Authentication failed - token invalid or expired";

// The server has no suspended status: it bans the account with this reason.
export function isSuspended(account: Pick<Account, "banStatus" | "banReason">): boolean {
  return isBanned(account) && account.banReason === BAN_REASON_SUSPENDED;
}

export function isBonusActive(bonus: AccountBonus, nowSec: number): boolean {
  return (
    bonus.status.toUpperCase() === "ACTIVE" && (bonus.expiresAt <= 0 || bonus.expiresAt > nowSec)
  );
}

export function bonusCreditsLeft(bonuses: readonly AccountBonus[], nowSec: number): number {
  return bonuses.reduce(
    (left, bonus) =>
      isBonusActive(bonus, nowSec)
        ? left + Math.max(bonus.usageLimit - bonus.usageCurrent, 0)
        : left,
    0,
  );
}

function isOutOfCredits(
  account: Pick<Account, "usageLimit" | "usageCurrent" | "overageStatus" | "bonuses">,
  allowOverUsage: boolean,
  nowSec: number,
): boolean {
  if (account.usageLimit <= 0 || account.usageCurrent < account.usageLimit) return false;
  if (bonusCreditsLeft(account.bonuses, nowSec) > 0) return false;
  return account.overageStatus.toUpperCase() !== "ENABLED" && !allowOverUsage;
}

export function accountStatus(
  account: Account,
  nowSec: number,
  allowOverUsage = false,
): AccountStatus {
  if (isBanned(account)) return isSuspended(account) ? "suspended" : "banned";
  if (!account.hasToken) return "noToken";
  if (isOutOfCredits(account, allowOverUsage, nowSec)) return "outOfCredits";
  if (account.creditLimitHit) return "creditLimit";
  if (account.expiresAt && account.expiresAt < nowSec) return "expired";
  if (!account.enabled || account.silent || account.banStatus === DISABLED_BAN_STATUS) {
    return "disabled";
  }
  return "active";
}

export function creditLimitReason(account: Account, t: TFunction, lang: Lang): string {
  return t("detail.creditLimitReached", { limit: formatCreditAmount(account.creditLimit, lang) });
}

function statusRank(status: AccountStatus): number {
  return ACCOUNT_STATUSES.indexOf(status);
}

export type StatusGroup = "active" | "attention" | "disabled";
export const STATUS_GROUPS: readonly StatusGroup[] = ["active", "attention", "disabled"];

export function statusGroup(status: AccountStatus): StatusGroup {
  return status === "active" || status === "disabled" ? status : "attention";
}

export function statusFilterGroup(
  filter: AccountStatusFilter | undefined,
): StatusGroup | undefined {
  if (!filter) return undefined;
  return filter === "attention" ? "attention" : statusGroup(filter);
}

const AUTH_IDS: Readonly<Record<string, string>> = {
  idc: "enterprise",
  enterprise: "enterprise",
  external_idp: "microsoft",
  azuread: "microsoft",
  microsoft: "microsoft",
  apikey: "apiKey",
  api_key: "apiKey",
  social: "social",
  builderid: "builderId",
  github: "github",
  google: "google",
};

export function authKey(account: Pick<Account, "provider" | "authMethod">): string {
  const raw = (account.provider || account.authMethod || "").toLowerCase();
  return AUTH_IDS[raw] ?? raw;
}

// Kiro lists no profiles for these: Builder ID gets 403, social an empty list.
const NO_PROFILE_AUTH: ReadonlySet<string> = new Set([
  "builderId",
  "social",
  "github",
  "google",
  "apiKey",
]);

export function supportsKiroProfiles(account: Pick<Account, "provider" | "authMethod">): boolean {
  return !NO_PROFILE_AUTH.has(authKey(account));
}

export type FilterDimension = "status" | "plan" | "auth" | "region" | "enabled" | "tag";
export const FILTER_DIMENSIONS: readonly FilterDimension[] = [
  "status",
  "plan",
  "auth",
  "region",
  "enabled",
  "tag",
];
export type AccountFilters = Pick<AccountsSearch, "q" | FilterDimension>;

export function matchesQuery(account: Account, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return (
    account.email.toLowerCase().includes(needle) ||
    account.nickname.toLowerCase().includes(needle) ||
    account.notes.toLowerCase().includes(needle) ||
    account.tags.some((tag) => tag.toLowerCase().includes(needle))
  );
}

export function filterOptions(
  values: readonly AccountFilterOption[],
  dimension: FilterDimension,
  t: TFunction,
): AccountFilterOption[] {
  const list = values.map((option) => ({ ...option, label: optionLabel(option, dimension, t) }));
  if (dimension === "status") {
    return list.sort(
      (a, b) => statusRank(a.value as AccountStatus) - statusRank(b.value as AccountStatus),
    );
  }
  if (dimension === "enabled") return list.sort((a) => (a.value === "on" ? -1 : 1));
  return list.sort((a, b) => compareText(a.label, b.label));
}

function optionLabel(
  { value, label }: AccountFilterOption,
  dimension: FilterDimension,
  t: TFunction,
): string {
  switch (dimension) {
    case "status":
      return t(`health.${value}`);
    case "plan":
      return planLabel({ subscriptionType: value, subscriptionTitle: label }, t);
    case "auth":
      return formatAuthMethod(label, t);
    case "enabled":
      return value === "on" ? t("filter.enabledOn") : t("filter.enabledOff");
    case "region":
    case "tag":
      return label;
  }
}

export function defaultSortDesc(column: string): boolean {
  return column === "usage" || column === "requests" || column === "lastUsed";
}

export function usagePercent(fraction: number): number {
  const pct = fraction * 100;
  if (!Number.isFinite(pct)) return 0;
  return Math.min(100, Math.max(0, pct));
}

export function formatCreditAmount(value: number, lang?: Lang): string {
  if (roundsToZero(value, 1)) return belowStep(1, lang);
  return numberFormat(lang, { maximumFractionDigits: 1 }).format(
    Number.isFinite(value) ? value : 0,
  );
}

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

// A bare date is formatted in UTC so it never shifts with the viewer time zone.
export function formatResetDate(value: string, lang?: Lang): string {
  const text = value.trim();
  if (!text) return EMPTY;
  const dateOnly = DATE_ONLY_PATTERN.exec(text);
  const date = dateOnly
    ? new Date(Date.UTC(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3])))
    : new Date(text);
  if (Number.isNaN(date.getTime())) return text;
  return dateTimeFormat(lang, {
    dateStyle: "medium",
    ...(dateOnly ? { timeZone: "UTC" } : {}),
  }).format(date);
}

export function resetDateSec(value: string): number | null {
  const text = value.trim();
  if (!text) return null;
  const dateOnly = DATE_ONLY_PATTERN.exec(text);
  const ms = dateOnly
    ? Date.UTC(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]))
    : new Date(text).getTime();
  return Number.isNaN(ms) ? null : Math.floor(ms / 1000);
}

export function planLabel(
  account: Pick<Account, "subscriptionType" | "subscriptionTitle">,
  t: TFunction,
): string {
  if (subscriptionTier(account.subscriptionType)) {
    return subscriptionLabel(account.subscriptionType, t);
  }
  return account.subscriptionTitle || account.subscriptionType || EMPTY;
}

type CreditTone = "default" | "warning" | "destructive";

export function creditTone(pct: number): CreditTone {
  if (pct > 90) return "destructive";
  if (pct > 70) return "warning";
  return "default";
}

type TrialExpiry = { kind: "expired" } | { kind: "today" } | { kind: "days"; days: number };

export function trialExpiry(trialExpiresAt: number, nowMs: number): TrialExpiry | null {
  if (!trialExpiresAt) return null;
  const left = trialExpiresAt * 1000 - nowMs;
  if (left < 0) return { kind: "expired" };
  if (left < DAY_MS) return { kind: "today" };
  const days = Math.ceil(left / DAY_MS);
  if (days <= 7) return { kind: "days", days };
  return null;
}

type TokenExpiry = { kind: "none" } | { kind: "expired" } | { kind: "left"; seconds: number };

export function tokenExpiry(expiresAt: number, nowSec: number): TokenExpiry {
  if (!expiresAt) return { kind: "none" };
  const diff = expiresAt - nowSec;
  if (diff <= 0) return { kind: "expired" };
  return { kind: "left", seconds: diff };
}

export function formatTokenExpiry(expiry: TokenExpiry, t: TFunction, lang?: Lang): string {
  if (expiry.kind === "none") return EMPTY;
  if (expiry.kind === "expired") return t("time.expired");
  const { seconds } = expiry;
  return formatDuration(seconds < 60 ? seconds : Math.floor(seconds / 60) * 60, lang);
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX32_PATTERN = /^[0-9a-f]{32}$/i;

export function isValidMachineId(value: string): boolean {
  const trimmed = value.trim();
  return trimmed === "" || UUID_PATTERN.test(trimmed) || HEX32_PATTERN.test(trimmed);
}

export function proxyDisplayUrl(url: string): string {
  return url.trim().replace(/^([a-z][a-z0-9+.-]*:\/\/)([^:@/]*):[^@/]*@/i, "$1$2@");
}

// The server masks a saved proxy password with this; sending it back keeps the password.
const MASKED_PROXY_PASSWORD = "********";

export function hasMaskedProxyPassword(url: string): boolean {
  return url.includes(`:${MASKED_PROXY_PASSWORD}@`);
}

export { isValidProxyUrl } from "@/features/settings/lib/proxy-url";

// Keep provider and region: import otherwise falls back to us-east-1 and BuilderId/Google.
export function buildCopyJson(account: AccountFull): Record<string, unknown> {
  if (account.authMethod === "api_key") {
    return {
      kiroApiKey: account.kiroApiKey || account.accessToken,
      region: account.region,
      authMethod: "api_key",
    };
  }
  const { clientId, clientSecret, accessToken, refreshToken } = account;
  if (account.authMethod === "external_idp") {
    const { authMethod, provider, userId, profileArn, tokenEndpoint, issuerUrl, scopes } = account;
    return {
      clientId,
      accessToken,
      refreshToken,
      authMethod,
      provider,
      userId,
      profileArn,
      tokenEndpoint,
      issuerUrl,
      scopes,
    };
  }
  const { provider, region } = account;
  return { clientId, clientSecret, accessToken, refreshToken, provider, region };
}

export function buildExportCopy(data: ExportData): Record<string, unknown>[] {
  return data.accounts.map((account) => {
    const { credentials } = account;
    const { clientId, clientSecret, accessToken, refreshToken, authMethod, region } = credentials;
    if (authMethod === "api_key") return { kiroApiKey: accessToken, region, authMethod };
    if (authMethod === "external_idp") {
      const { provider, tokenEndpoint, issuerUrl, scopes } = credentials;
      const { userId, profileArn } = account;
      return {
        clientId,
        accessToken,
        refreshToken,
        authMethod,
        provider,
        userId,
        profileArn,
        tokenEndpoint,
        issuerUrl,
        scopes,
      };
    }
    const { provider } = credentials;
    return { clientId, clientSecret, accessToken, refreshToken, provider, region };
  });
}

export function exportFilename(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `kiro-accounts-${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.json`;
}

export function modelRate(model: Pick<ModelInfo, "rateMultiplier">): number {
  return model.rateMultiplier || 1;
}

export function sortModels(models: ModelInfo[]): ModelInfo[] {
  return [...models].sort((a, b) => {
    if (a.modelId === "auto") return -1;
    if (b.modelId === "auto") return 1;
    return modelRate(a) - modelRate(b);
  });
}

export function overageEnabled(account: Pick<Account, "overageStatus">): boolean {
  return account.overageStatus.toUpperCase() === "ENABLED";
}

export function overageCapable(account: Pick<Account, "overageCapability">): boolean {
  return account.overageCapability.toUpperCase() !== "NOT_OVERAGE_CAPABLE";
}

const FAILURE_NAMES_SHOWN = 3;

export function describeFailures(
  results: readonly AccountActionResult[] | undefined,
  nameOf: (id: string) => string,
  t: TFunction,
): string {
  const groups = new Map<string, { reason: string; ids: string[] }>();
  for (const result of results ?? []) {
    if (result.ok) continue;
    const reason =
      serverCodeMessage(result.code, result, t) ??
      (result.status === "not_found" ? t("batch.notFound") : (result.error ?? ""));
    const key = reason ? `reason:${reason}` : `id:${result.id}`;
    const group = groups.get(key);
    if (group) group.ids.push(result.id);
    else groups.set(key, { reason, ids: [result.id] });
  }
  if (groups.size === 0) return "";
  const entries = [...groups.values()];
  const lines = entries.slice(0, FAILURE_NAMES_SHOWN).map(({ reason, ids }) => {
    const name = nameOf(ids[0]);
    if (ids.length > 1) return t("batch.failureShared", { name, count: ids.length - 1, reason });
    return reason ? t("batch.failureItem", { name, reason }) : name;
  });
  const rest = entries
    .slice(FAILURE_NAMES_SHOWN)
    .reduce((total, group) => total + group.ids.length, 0);
  if (rest > 0) lines.push(t("batch.moreFailures", { count: rest }));
  return joinList(t, lines);
}
