import { queryOptions } from "@tanstack/react-query";
import {
  API_KEY_USAGE_RANGES,
  type ApiKeyUsageBreakdown,
  type ApiKeyUsageBreakdownItem,
  type ApiKeyUsageEntry,
  type ApiKeyUsageKind,
  type ApiKeyUsageRange,
  type ApiKeyUsageResponse,
  type ApiKeyUsageTotals,
  browserTzOffset,
} from "@/lib/api/api-key-usage";
import {
  clearUserToken,
  getUserToken,
  setUserToken,
  subscribeUserSession,
} from "@/lib/auth/user-session";
import { queryClient } from "@/lib/query-client";
import type { TimeBucket } from "@/lib/time-buckets";
import { noop } from "@/lib/utils";
import { apiRequest } from "./client";
import { ApiError, isApiError } from "./errors";
import { queryKeys } from "./query-keys";
import {
  REQUEST_CLIENTS,
  REQUEST_ENDPOINTS,
  REQUEST_ERROR_TYPES,
  type RequestClient,
  type RequestEndpoint,
  type RequestErrorType,
} from "./types";

export const USER_API_BASE = "/user/api";

export interface UserKey {
  id: string;
  name: string;
  keyMasked: string;
  enabled: boolean;
  expired: boolean;
  createdAt: number;
  lastUsedAt: number;
  expiresAt: number;
  tokenLimit: number;
  tokensUsed: number;
  creditLimit: number;
  creditsUsed: number;
  callLimit: number;
  successfulCalls: number;
  requestsCount: number;
  rpmLimit: number;
  allowedModels: string[];
  keysRequired: boolean;
}

export interface UserUsage extends ApiKeyUsageResponse {
  previous?: ApiKeyUsageTotals;
}
export type UserUsageClient = RequestClient | RequestEndpoint | "other";
export const USER_USAGE_OTHER_CLIENT = "other";

interface UserUsageClientItem extends ApiKeyUsageBreakdownItem {
  id: UserUsageClient;
}

export interface UserUsageBreakdown extends ApiKeyUsageBreakdown {
  clients: UserUsageClientItem[];
}
export type UserUsageRange = ApiKeyUsageRange;

type UserRequestStatus = "all" | "success" | "error";

export interface UserRequest {
  ts: number;
  model: string;
  endpoint: RequestEndpoint | "";
  client: RequestClient | "";
  inTokens: number;
  outTokens: number;
  totalTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  credits: number;
  success: boolean;
  status: number;
  durationMs: number;
  errorType: RequestErrorType | "";
  requestId: string;
  tries: number;
}

export const USER_REQUEST_SORTS = [
  "time",
  "status",
  "model",
  "tokens",
  "credits",
  "duration",
] as const;
export type UserRequestSort = (typeof USER_REQUEST_SORTS)[number];
type UserRequestOrder = "asc" | "desc";

interface UserRequestCounts {
  all: number;
  succeeded: number;
  failed: number;
}

export interface UserRequestPage {
  requests: UserRequest[];
  total: number;
  page: number;
  pageSize: number;
  sort: UserRequestSort;
  order: UserRequestOrder;
  counts?: UserRequestCounts;
}

interface UserRequestsParams {
  page?: number;
  pageSize?: number;
  status?: UserRequestStatus;
  sort?: UserRequestSort;
  order?: UserRequestOrder;
}

const USER_REQUESTS_PAGE_SIZE = 25;
const USER_REQUESTS_MAX_PAGE_SIZE = 100;

type Loose = Record<string, unknown>;

function record(value: unknown): Loose {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Loose)
    : {};
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function count(value: unknown): number {
  return Math.max(0, Math.round(num(value)));
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

const TIME_BUCKETS: readonly TimeBucket[] = ["hour", "day", "week", "month", "year"];
const USAGE_KINDS: readonly ApiKeyUsageKind[] = ["key", "deleted", "invalid", "none"];

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

export function normalizeUserKey(value: unknown): UserKey {
  const res = record(value);
  return {
    id: str(res.id),
    name: str(res.name).trim(),
    keyMasked: str(res.keyMasked),
    enabled: res.enabled === true,
    expired: res.expired === true,
    createdAt: count(res.createdAt),
    lastUsedAt: count(res.lastUsedAt),
    expiresAt: count(res.expiresAt),
    tokenLimit: count(res.tokenLimit),
    tokensUsed: count(res.tokensUsed),
    creditLimit: Math.max(0, num(res.creditLimit)),
    creditsUsed: Math.max(0, num(res.creditsUsed)),
    callLimit: count(res.callLimit),
    successfulCalls: count(res.successfulCalls),
    requestsCount: count(res.requestsCount),
    rpmLimit: count(res.rpmLimit),
    allowedModels: list(res.allowedModels).filter(
      (model): model is string => typeof model === "string" && model !== "",
    ),
    keysRequired: res.keysRequired !== false,
  };
}

function normalizeTotals(value: unknown): ApiKeyUsageTotals {
  const res = record(value);
  const inTokens = count(res.inTokens);
  const outTokens = count(res.outTokens);
  return {
    requests: count(res.requests),
    succeeded: count(res.succeeded),
    failed: count(res.failed),
    inTokens,
    outTokens,
    tokens: typeof res.tokens === "number" ? count(res.tokens) : inTokens + outTokens,
    credits: Math.max(0, num(res.credits)),
  };
}

function optionalTotals(value: unknown): ApiKeyUsageTotals | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? normalizeTotals(value)
    : undefined;
}

function normalizeEntry(value: unknown, buckets: number): ApiKeyUsageEntry {
  const res = record(value);
  const series = list(res.series).slice(0, buckets).map(normalizeTotals);
  while (series.length < buckets) series.push(normalizeTotals(null));
  const name = str(res.name);
  const keyMasked = str(res.keyMasked);
  const earlier = optionalTotals(res.earlier);
  return {
    id: str(res.id),
    kind: oneOf(res.kind, USAGE_KINDS, "key"),
    ...(name ? { name } : {}),
    ...(keyMasked ? { keyMasked } : {}),
    totals: normalizeTotals(res.totals),
    series,
    ...(earlier ? { earlier } : {}),
  };
}

export function normalizeUserUsage(value: unknown, range: UserUsageRange = "24h"): UserUsage {
  const res = record(value);
  const buckets = list(res.buckets).map(num);
  const earlier = optionalTotals(res.earlier);
  const shownRange = oneOf(res.range, API_KEY_USAGE_RANGES, range);
  const previous = shownRange === "all" ? undefined : optionalTotals(res.previous);
  return {
    range: shownRange,
    bucket: oneOf(res.bucket, TIME_BUCKETS, "day"),
    bucketSeconds: count(res.bucketSeconds),
    tzOffset: Math.round(num(res.tzOffset)),
    from: count(res.from),
    to: count(res.to),
    nowUnix: count(res.nowUnix),
    buckets,
    totals: normalizeTotals(res.totals),
    keys: list(res.keys).map((entry) => normalizeEntry(entry, buckets.length)),
    ...(earlier ? { earlier } : {}),
    ...(previous ? { previous } : {}),
  };
}

function normalizeBreakdownItem(value: unknown): ApiKeyUsageBreakdownItem {
  const res = record(value);
  return {
    id: str(res.id),
    requests: count(res.requests),
    succeeded: count(res.succeeded),
    failed: count(res.failed),
    tokens: count(res.tokens),
    credits: Math.max(0, num(res.credits)),
  };
}

function isUsageClient(id: string): id is RequestClient | RequestEndpoint {
  return (
    (REQUEST_CLIENTS as readonly string[]).includes(id) ||
    (REQUEST_ENDPOINTS as readonly string[]).includes(id)
  );
}

function normalizeClients(value: unknown): UserUsageClientItem[] {
  const byId = new Map<UserUsageClient, UserUsageClientItem>();
  for (const raw of list(value)) {
    const item = normalizeBreakdownItem(raw);
    const id = isUsageClient(item.id) ? item.id : USER_USAGE_OTHER_CLIENT;
    const sum = byId.get(id);
    if (!sum) {
      byId.set(id, { ...item, id });
      continue;
    }
    sum.requests += item.requests;
    sum.succeeded += item.succeeded;
    sum.failed += item.failed;
    sum.tokens += item.tokens;
    sum.credits += item.credits;
  }
  return [...byId.values()].sort(
    (a, b) => b.requests - a.requests || b.credits - a.credits || a.id.localeCompare(b.id),
  );
}

export function normalizeUserUsageBreakdown(
  value: unknown,
  range: UserUsageRange = "24h",
): UserUsageBreakdown {
  const res = record(value);
  return {
    ref: str(res.ref),
    range: oneOf(res.range, API_KEY_USAGE_RANGES, range),
    from: count(res.from),
    to: count(res.to),
    models: list(res.models).map(normalizeBreakdownItem),
    accounts: [],
    clients: normalizeClients(res.clients),
  };
}

export function normalizeUserRequest(value: unknown): UserRequest {
  const res = record(value);
  const success = res.success === true;
  const inTokens = count(res.inTokens);
  const outTokens = count(res.outTokens);
  const errorType = str(res.errorType);
  return {
    ts: count(res.ts),
    model: str(res.model),
    endpoint: oneOf<RequestEndpoint | "">(res.endpoint, REQUEST_ENDPOINTS, ""),
    client: oneOf<RequestClient | "">(res.client, REQUEST_CLIENTS, ""),
    inTokens,
    outTokens,
    totalTokens:
      typeof res.totalTokens === "number" ? count(res.totalTokens) : inTokens + outTokens,
    cacheReadTokens: count(res.cacheReadTokens),
    cacheWriteTokens: count(res.cacheWriteTokens),
    credits: Math.max(0, num(res.credits)),
    success,
    status: count(res.status),
    durationMs: count(res.durationMs),
    errorType:
      !errorType || (success && errorType !== "refusal")
        ? ""
        : oneOf(errorType, REQUEST_ERROR_TYPES, "unknown"),
    requestId: str(res.requestId),
    tries: count(res.tries),
  };
}

function clampPageSize(value: number | undefined): number {
  if (!value || !Number.isFinite(value)) return USER_REQUESTS_PAGE_SIZE;
  return Math.min(USER_REQUESTS_MAX_PAGE_SIZE, Math.max(1, Math.round(value)));
}

function normalizeCounts(value: unknown): UserRequestCounts | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const res = record(value);
  const succeeded = count(res.succeeded);
  const failed = count(res.failed);
  return {
    all: typeof res.all === "number" ? count(res.all) : succeeded + failed,
    succeeded,
    failed,
  };
}

export function normalizeUserRequestPage(
  value: unknown,
  params: UserRequestsParams = {},
): UserRequestPage {
  const res = record(value);
  const page = count(res.page) || Math.max(1, Math.round(params.page ?? 1));
  const counts = normalizeCounts(res.counts);
  return {
    requests: list(res.requests).map(normalizeUserRequest),
    total: count(res.total),
    page,
    pageSize: count(res.pageSize) || clampPageSize(params.pageSize),
    sort: oneOf(res.sort, USER_REQUEST_SORTS, params.sort ?? "time"),
    order: oneOf<UserRequestOrder>(res.order, ["asc", "desc"], params.order ?? "desc"),
    ...(counts ? { counts } : {}),
  };
}

interface UserRequestOptions {
  method?: "GET" | "POST" | "DELETE";
  body?: unknown;
  query?: Record<string, string | number | undefined>;
  signal?: AbortSignal;
}

function expiredError(): ApiError {
  return new ApiError({
    status: 401,
    serverMessage: "Unauthorized",
    body: { error: "Unauthorized", code: "user_session_expired" },
  });
}

// A 401 ends the session only if the request's token was not already replaced.
async function userRequest<T>(path: string, options: UserRequestOptions = {}): Promise<T> {
  const token = getUserToken();
  if (!token) throw expiredError();
  try {
    return await apiRequest<T>(path, {
      ...options,
      auth: false,
      base: USER_API_BASE,
      headers: { "X-User-Token": token },
    });
  } catch (error) {
    if (isApiError(error) && error.status === 401 && getUserToken() === token) {
      clearUserToken("expired");
    }
    throw error;
  }
}

// The contract sends seconds, but a ms epoch (as the admin session uses) is taken as is.
function expiryMs(value: unknown): number {
  const at = num(value);
  if (at <= 0) return 0;
  return at > 1e12 ? at : at * 1000;
}

export async function signInWithKey(key: string, staySignedIn: boolean): Promise<void> {
  const res = record(
    await apiRequest<unknown>("/session", {
      method: "POST",
      body: { key, remember: staySignedIn },
      auth: false,
      base: USER_API_BASE,
    }),
  );
  const token = str(res.token);
  if (!token) throw new ApiError({ status: 401, serverMessage: "Unauthorized", body: res });
  setUserToken(token, staySignedIn, expiryMs(res.expiresAt));
}

export async function signOutUser(): Promise<void> {
  const token = getUserToken();
  if (token) {
    // The browser signs out even when the server cannot be reached.
    await apiRequest("/session", {
      method: "DELETE",
      auth: false,
      base: USER_API_BASE,
      headers: { "X-User-Token": token },
    }).catch(noop);
  }
  clearUserToken("signed-out");
}

export async function getUserKey(signal?: AbortSignal): Promise<UserKey> {
  return normalizeUserKey(await userRequest("/key", { signal }));
}

export async function getUserUsage(
  range: UserUsageRange,
  tzOffset: number,
  signal?: AbortSignal,
): Promise<UserUsage> {
  const res = await userRequest("/usage", { query: { range, tzOffset }, signal });
  return normalizeUserUsage(res, range);
}

export async function getUserUsageBreakdown(
  range: UserUsageRange,
  tzOffset: number,
  signal?: AbortSignal,
): Promise<UserUsageBreakdown> {
  const res = await userRequest("/usage/breakdown", { query: { range, tzOffset }, signal });
  return normalizeUserUsageBreakdown(res, range);
}

function requestsParams(params: UserRequestsParams): Required<UserRequestsParams> {
  return {
    page: Math.max(1, Math.round(params.page ?? 1)),
    pageSize: clampPageSize(params.pageSize),
    status: params.status ?? "all",
    sort: params.sort ?? "time",
    order: params.order ?? "desc",
  };
}

export async function getUserRequests(
  params: UserRequestsParams = {},
  signal?: AbortSignal,
): Promise<UserRequestPage> {
  const query = requestsParams(params);
  const res = await userRequest("/requests", { query: { ...query }, signal });
  return normalizeUserRequestPage(res, query);
}

export function userKeyQuery() {
  return queryOptions({
    queryKey: queryKeys.userPanel.key(),
    queryFn: ({ signal }) => getUserKey(signal),
    refetchInterval: 30_000,
    staleTime: 15_000,
  });
}

// All time scans the whole log server-side, so it polls only every 5 minutes.
export function userUsageQuery(range: UserUsageRange, tzOffset = browserTzOffset()) {
  return queryOptions({
    queryKey: queryKeys.userPanel.usage(range, tzOffset),
    queryFn: ({ signal }) => getUserUsage(range, tzOffset, signal),
    refetchInterval: range === "all" ? 300_000 : 60_000,
    staleTime: 30_000,
  });
}

export function userUsageBreakdownQuery(range: UserUsageRange, tzOffset = browserTzOffset()) {
  return queryOptions({
    queryKey: queryKeys.userPanel.breakdown(range, tzOffset),
    queryFn: ({ signal }) => getUserUsageBreakdown(range, tzOffset, signal),
    refetchInterval: range === "all" ? 300_000 : 60_000,
    staleTime: 30_000,
  });
}

export function userRequestsQuery(params: UserRequestsParams = {}) {
  const key = requestsParams(params);
  return queryOptions({
    queryKey: queryKeys.userPanel.requests(key),
    queryFn: ({ signal }) => getUserRequests(key, signal),
    refetchInterval: 30_000,
    staleTime: 15_000,
  });
}

// Security: the previous key's data must not survive in the cache.
subscribeUserSession(() => {
  queryClient.removeQueries({ queryKey: queryKeys.userPanel.all });
});
