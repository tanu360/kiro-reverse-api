import { defaultParseSearch } from "@tanstack/react-router";

export type OverviewRange = "1h" | "6h" | "24h" | "all";
interface OverviewSearch {
  range?: OverviewRange;
}

export const ACCOUNT_STATUSES = [
  "banned",
  "suspended",
  "noToken",
  "outOfCredits",
  "creditLimit",
  "expired",
  "disabled",
  "active",
] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

const ACCOUNT_STATUS_FILTERS = [...ACCOUNT_STATUSES, "attention"] as const;
export type AccountStatusFilter = (typeof ACCOUNT_STATUS_FILTERS)[number];

export const ACCOUNT_SORTS = [
  "account",
  "status",
  "usage",
  "requests",
  "lastUsed",
  "expiry",
] as const;
export type AccountSort = (typeof ACCOUNT_SORTS)[number];

export interface AccountsSearch {
  add?: true;
  q?: string;
  status?: AccountStatusFilter;
  plan?: string;
  auth?: string;
  region?: string;
  enabled?: "on" | "off";
  tag?: string;
  sort?: AccountSort;
  order?: "asc" | "desc";
  page?: number;
  pageSize?: 10 | 25 | 50 | 100;
}

export const REQUEST_SORTS = [
  "time",
  "status",
  "account",
  "api_key",
  "model",
  "tokens",
  "credits",
  "duration",
] as const;
export type RequestSort = (typeof REQUEST_SORTS)[number];

export interface RequestsSearch {
  page?: number;
  pageSize?: 10 | 25 | 50 | 100;
  search?: string;
  status?: "success" | "failed" | "refused";
  conversation?: string;
  sort?: RequestSort;
  order?: "asc" | "desc";
}

interface LoginSearch {
  redirect?: string;
}

const OVERVIEW_RANGES: readonly OverviewRange[] = ["1h", "6h", "24h", "all"];
const PAGE_SIZES: readonly NonNullable<RequestsSearch["pageSize"]>[] = [10, 25, 50, 100];

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : undefined;
}

// Accept numbers: the default search parser JSON-decodes them.
function text(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "string" && value !== "" ? value : undefined;
}

function integer(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isInteger(n) ? n : undefined;
}

// Return every key, even as undefined, or the raw invalid URL value leaks through the merge.

export function validateOverviewSearch(input: Record<string, unknown>): OverviewSearch {
  return { range: oneOf(input.range, OVERVIEW_RANGES) };
}

function pageNumber(value: unknown): number | undefined {
  const n = integer(value);
  return n !== undefined && n >= 1 ? n : undefined;
}

function pageSize(value: unknown): RequestsSearch["pageSize"] {
  const n = integer(value);
  return n !== undefined && (PAGE_SIZES as readonly number[]).includes(n)
    ? (n as RequestsSearch["pageSize"])
    : undefined;
}

export function validateAccountsSearch(input: Record<string, unknown>): AccountsSearch {
  const add = input.add === true || input.add === 1 || input.add === "1" || input.add === "true";
  const legacyEnabled = input.status === "enabled" ? "on" : undefined;
  return {
    add: add ? true : undefined,
    q: text(input.q),
    status: oneOf(input.status, ACCOUNT_STATUS_FILTERS),
    plan: text(input.plan),
    auth: text(input.auth),
    region: text(input.region),
    enabled: oneOf(input.enabled, ["on", "off"] as const) ?? legacyEnabled,
    tag: text(input.tag),
    sort: oneOf(input.sort, ACCOUNT_SORTS),
    order: oneOf(input.order, ["asc", "desc"] as const),
    page: pageNumber(input.page),
    pageSize: pageSize(input.pageSize),
  };
}

function conversationId(value: unknown): string | undefined {
  const id = text(value);
  return id && /^[\w-]{1,64}$/.test(id) ? id : undefined;
}

export function validateRequestsSearch(input: Record<string, unknown>): RequestsSearch {
  return {
    page: pageNumber(input.page),
    pageSize: pageSize(input.pageSize),
    search: text(input.search),
    status: oneOf(input.status, ["success", "failed", "refused"] as const),
    conversation: conversationId(input.conversation),
    sort: oneOf(input.sort, REQUEST_SORTS),
    order: oneOf(input.order, ["asc", "desc"] as const),
  };
}

// Open-redirect guard: allow "/x" but never "//host" or "/\host".
function isSafeRedirect(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !value.startsWith("/\\")
  );
}

export function validateLoginSearch(input: Record<string, unknown>): LoginSearch {
  return { redirect: isSafeRedirect(input.redirect) ? input.redirect : undefined };
}

export function redirectTarget(redirect: string | undefined): {
  to: string;
  search: Record<string, string>;
} {
  if (!isSafeRedirect(redirect)) return { to: "/", search: {} };
  const withoutHash = redirect.split("#")[0] ?? "/";
  const queryStart = withoutHash.indexOf("?");
  const to = queryStart === -1 ? withoutHash : withoutHash.slice(0, queryStart);
  const search: Record<string, string> = {};
  if (queryStart !== -1) {
    // Use the router's parser: URLSearchParams would keep the quotes around numeric text.
    const parsed = defaultParseSearch(withoutHash.slice(queryStart));
    for (const [key, value] of Object.entries(parsed)) {
      search[key] = typeof value === "string" ? value : JSON.stringify(value);
    }
  }
  return { to: to || "/", search };
}
