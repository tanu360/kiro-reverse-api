import type {
  ApiKey,
  ApiKeyCreateRequest,
  ApiKeyRoutingMode,
  ApiKeyUpdateRequest,
} from "@/lib/api/types";

export const MAX_KEY_RPM = 10_000;
export const MAX_KEY_MODELS = 50;
export const MAX_KEY_MODEL_LENGTH = 128;
export const MAX_KEY_TAGS = 10;

export const KEY_ROUTING_MODES: readonly ApiKeyRoutingMode[] = [
  "inherit",
  "least_busy",
  "weighted",
  "priority",
  "reset_first",
];

type ApiKeyAccountScope = "all" | "selected";

type ApiKeyModelScope = "all" | "selected";

export interface ApiKeyFormValues {
  name: string;
  key: string;
  tokenLimit: number | null;
  creditLimit: number | null;
  callLimit: number | null;
  accountScope: ApiKeyAccountScope;
  accountIds: string[];
  accountTags: string[];
  modelScope: ApiKeyModelScope;
  allowedModels: string[];
  rpmLimit: number | null;
  expiresAt: number;
  routingMode: ApiKeyRoutingMode;
}

export interface ApiKeyFormData {
  name: string;
  key: string;
  tokenLimit: number;
  creditLimit: number;
  callLimit: number;
  accountIds: string[];
  accountTags: string[];
  allowedModels: string[];
  rpmLimit: number;
  expiresAt: number;
  routingMode: ApiKeyRoutingMode;
}

export type ApiKeyLimitField = "tokenLimit" | "creditLimit" | "callLimit" | "rpmLimit";

export type ApiKeyFormField = ApiKeyLimitField | "accountIds" | "allowedModels";

export type ApiKeyFormFailure =
  | { ok: false; error: "invalidLimits"; field: ApiKeyLimitField }
  | { ok: false; error: "noAccounts"; field: "accountIds" }
  | { ok: false; error: "noModels" | "tooManyModels" | "modelTooLong"; field: "allowedModels" };

type ApiKeyFormResult = { ok: true; value: ApiKeyFormData } | ApiKeyFormFailure;

export const EMPTY_API_KEY_FORM: ApiKeyFormValues = {
  name: "",
  key: "",
  tokenLimit: 0,
  creditLimit: 0,
  callLimit: 0,
  accountScope: "all",
  accountIds: [],
  accountTags: [],
  modelScope: "all",
  allowedModels: [],
  rpmLimit: 0,
  expiresAt: 0,
  routingMode: "inherit",
};

export function endOfLocalDay(date: Date): number {
  const end = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59);
  return Math.floor(end.getTime() / 1000);
}

export function expiryInDays(days: number, now: Date = new Date()): number {
  return endOfLocalDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));
}

export function uniqueModels(models: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of models) {
    const model = raw.trim();
    if (!model || seen.has(model.toLowerCase())) continue;
    seen.add(model.toLowerCase());
    out.push(model);
  }
  return out;
}

export function formValuesFromKey(apiKey: ApiKey): ApiKeyFormValues {
  const accountIds = apiKey.accountIds ?? [];
  const accountTags = apiKey.accountTags ?? [];
  const allowedModels = apiKey.allowedModels ?? [];
  return {
    name: apiKey.name ?? "",
    key: "",
    tokenLimit: apiKey.tokenLimit ?? 0,
    creditLimit: apiKey.creditLimit ?? 0,
    callLimit: apiKey.callLimit ?? 0,
    accountScope: accountIds.length > 0 || accountTags.length > 0 ? "selected" : "all",
    accountIds: [...accountIds],
    accountTags: [...accountTags],
    modelScope: allowedModels.length > 0 ? "selected" : "all",
    allowedModels: [...allowedModels],
    rpmLimit: apiKey.rpmLimit ?? 0,
    expiresAt: apiKey.expiresAt ?? 0,
    routingMode: apiKey.routingMode ?? "inherit",
  };
}

function isWholeCount(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && Number.isInteger(value);
}

export function parseApiKeyForm(values: ApiKeyFormValues): ApiKeyFormResult {
  const tokenLimit = values.tokenLimit ?? 0;
  const creditLimit = values.creditLimit ?? 0;
  const callLimit = values.callLimit ?? 0;
  const rpmLimit = values.rpmLimit ?? 0;
  const tokensValid = isWholeCount(tokenLimit);
  const creditsValid = Number.isFinite(creditLimit) && creditLimit >= 0;
  if (!tokensValid) return { ok: false, error: "invalidLimits", field: "tokenLimit" };
  if (!creditsValid) return { ok: false, error: "invalidLimits", field: "creditLimit" };
  if (!isWholeCount(callLimit)) return { ok: false, error: "invalidLimits", field: "callLimit" };
  if (!isWholeCount(rpmLimit) || rpmLimit > MAX_KEY_RPM) {
    return { ok: false, error: "invalidLimits", field: "rpmLimit" };
  }
  const selected = values.accountScope === "selected";
  if (selected && values.accountIds.length === 0 && values.accountTags.length === 0) {
    return { ok: false, error: "noAccounts", field: "accountIds" };
  }
  const modelsSelected = values.modelScope === "selected";
  const models = modelsSelected ? uniqueModels(values.allowedModels) : [];
  if (modelsSelected && models.length === 0) {
    return { ok: false, error: "noModels", field: "allowedModels" };
  }
  if (models.length > MAX_KEY_MODELS) {
    return { ok: false, error: "tooManyModels", field: "allowedModels" };
  }
  if (models.some((model) => model.length > MAX_KEY_MODEL_LENGTH)) {
    return { ok: false, error: "modelTooLong", field: "allowedModels" };
  }
  const expiresAt =
    Number.isFinite(values.expiresAt) && values.expiresAt > 0 ? values.expiresAt : 0;
  return {
    ok: true,
    value: {
      name: values.name.trim(),
      key: values.key.trim(),
      tokenLimit,
      creditLimit,
      callLimit,
      accountIds: selected ? [...new Set(values.accountIds)] : [],
      accountTags: selected ? [...new Set(values.accountTags)] : [],
      allowedModels: models,
      rpmLimit,
      expiresAt,
      routingMode: values.routingMode,
    },
  };
}

export function buildCreateRequest(data: ApiKeyFormData): ApiKeyCreateRequest {
  const request: ApiKeyCreateRequest = {
    name: data.name,
    enabled: true,
    tokenLimit: data.tokenLimit,
    creditLimit: data.creditLimit,
    callLimit: data.callLimit,
    accountIds: data.accountIds,
    accountTags: data.accountTags,
    allowedModels: data.allowedModels,
    rpmLimit: data.rpmLimit,
    expiresAt: data.expiresAt,
    routingMode: data.routingMode,
  };
  if (data.key) request.key = data.key;
  return request;
}

export function buildUpdateRequest(data: ApiKeyFormData): ApiKeyUpdateRequest {
  return {
    name: data.name,
    key: data.key || "",
    tokenLimit: data.tokenLimit,
    creditLimit: data.creditLimit,
    callLimit: data.callLimit,
    accountIds: data.accountIds,
    accountTags: data.accountTags,
    allowedModels: data.allowedModels,
    rpmLimit: data.rpmLimit,
    expiresAt: data.expiresAt,
    routingMode: data.routingMode,
  };
}

export function isKeyExpired(apiKey: ApiKey, nowSec: number = Date.now() / 1000): boolean {
  return (
    Boolean(apiKey.expired) || (Boolean(apiKey.expiresAt) && (apiKey.expiresAt ?? 0) <= nowSec)
  );
}

export function limitReachedReason(apiKey: ApiKey): "disabled" | "calls" | null {
  const tokenLimit = apiKey.tokenLimit ?? 0;
  const creditLimit = apiKey.creditLimit ?? 0;
  const callLimit = apiKey.callLimit ?? 0;
  if (
    (tokenLimit > 0 && apiKey.tokensUsed >= tokenLimit) ||
    (creditLimit > 0 && apiKey.creditsUsed >= creditLimit)
  ) {
    return "disabled";
  }
  if (callLimit > 0 && (apiKey.successfulCalls ?? 0) >= callLimit) return "calls";
  return null;
}

// Epsilon absorbs float error: 29/100*100 is 28.999999999999996.
export function flooredShare(used: number, limit: number, digits = 0): number {
  if (limit <= 0) return 0;
  if (used >= limit) return 1;
  const steps = 100 * 10 ** digits;
  return Math.min(steps - 1, Math.floor((used / limit) * steps + 1e-9)) / steps;
}

const LIMIT_WARNING = 0.75;

export function limitTone(used: number, limit: number): "default" | "warning" | "destructive" {
  if (limit <= 0) return "default";
  if (used >= limit) return "destructive";
  return used / limit >= LIMIT_WARNING ? "warning" : "default";
}

export const LIMIT_TONE_TEXT = {
  default: null,
  warning: "text-warning-foreground",
  destructive: "text-destructive-foreground",
} as const;

export function countEnabledKeys(keys: readonly ApiKey[]): number {
  return keys.filter((k) => k.enabled).length;
}

export function wouldLockOutClients(
  keys: readonly ApiKey[],
  id: string,
  requireApiKey: boolean,
): boolean {
  if (!requireApiKey) return false;
  const target = keys.find((k) => k.id === id);
  return Boolean(target?.enabled) && countEnabledKeys(keys) === 1;
}
