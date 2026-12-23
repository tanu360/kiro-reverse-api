import { queryOptions } from "@tanstack/react-query";
import type { TimeBucket } from "../time-buckets";
import { apiRequest } from "./client";
import { queryKeys } from "./query-keys";

export type ApiKeyUsageRange = "24h" | "7d" | "30d" | "all";
export const API_KEY_USAGE_RANGES: readonly ApiKeyUsageRange[] = ["24h", "7d", "30d", "all"];

export type ApiKeyUsageKind = "key" | "deleted" | "invalid" | "none";

export interface ApiKeyUsageTotals {
  requests: number;
  succeeded: number;
  failed: number;
  inTokens: number;
  outTokens: number;
  tokens: number;
  credits: number;
}

export interface ApiKeyUsageEntry {
  id: string;
  kind: ApiKeyUsageKind;
  name?: string;
  keyMasked?: string;
  totals: ApiKeyUsageTotals;
  series: ApiKeyUsageTotals[];
  earlier?: ApiKeyUsageTotals;
}

export interface ApiKeyUsageResponse {
  range: ApiKeyUsageRange;
  bucket: TimeBucket;
  bucketSeconds: number;
  tzOffset: number;
  from: number;
  to: number;
  nowUnix: number;
  buckets: number[];
  totals: ApiKeyUsageTotals;
  keys: ApiKeyUsageEntry[];
  earlier?: ApiKeyUsageTotals;
}

export function browserTzOffset(): number {
  return -new Date().getTimezoneOffset();
}

function getApiKeyUsage(range: ApiKeyUsageRange, tzOffset: number): Promise<ApiKeyUsageResponse> {
  return apiRequest("/api-keys/usage", { query: { range, tzOffset } });
}

export function apiKeyUsageQuery(range: ApiKeyUsageRange, tzOffset = browserTzOffset()) {
  return queryOptions({
    queryKey: [...queryKeys.apiKeys.all, "usage", range, tzOffset] as const,
    queryFn: () => getApiKeyUsage(range, tzOffset),
    refetchInterval: range === "all" ? 300_000 : 60_000,
    staleTime: 30_000,
  });
}

export interface ApiKeyUsageBreakdownItem {
  id: string;
  label?: string;
  requests: number;
  succeeded: number;
  failed: number;
  tokens: number;
  credits: number;
}

export interface ApiKeyUsageBreakdown {
  ref: string;
  range: ApiKeyUsageRange;
  from: number;
  to: number;
  models: ApiKeyUsageBreakdownItem[];
  accounts: ApiKeyUsageBreakdownItem[];
}

function getApiKeyUsageBreakdown(
  ref: string,
  range: ApiKeyUsageRange,
  tzOffset: number,
): Promise<ApiKeyUsageBreakdown> {
  return apiRequest("/api-keys/usage/breakdown", { query: { ref, range, tzOffset } });
}

export function apiKeyUsageBreakdownQuery(
  ref: string,
  range: ApiKeyUsageRange,
  tzOffset = browserTzOffset(),
) {
  return queryOptions({
    queryKey: [...queryKeys.apiKeys.all, "usage", "breakdown", ref, range, tzOffset] as const,
    queryFn: () => getApiKeyUsageBreakdown(ref, range, tzOffset),
    refetchInterval: range === "all" ? 300_000 : 60_000,
    staleTime: 30_000,
  });
}
