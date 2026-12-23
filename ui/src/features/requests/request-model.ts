// Pure helpers for the Requests page: URL state to API params, row keys, masking, badge tones.
import {
  REQUEST_ENDPOINTS,
  REQUEST_ERROR_TYPES,
  type RecentRequestsParams,
  type RequestEndpoint,
  type RequestErrorType,
  type RequestRecord,
} from "@/lib/api/types";
import { dateTimeFormat, EMPTY, formatDateTime, formatTime, unixToDate } from "@/lib/format";
import { type Lang, type TFunction, translate } from "@/lib/i18n";
import type { RequestSort, RequestsSearch } from "@/routes/-search";

export const DEFAULT_PAGE = 1;
export const DEFAULT_PAGE_SIZE = 25;
export const DEFAULT_SORT: RequestSort = "time";
export const DEFAULT_ORDER = "desc" as const;
export const PAGE_SIZES = [10, 25, 50, 100] as const;
export type PageSize = (typeof PAGE_SIZES)[number];

const ERROR_TYPES = REQUEST_ERROR_TYPES;
const ENDPOINTS = REQUEST_ENDPOINTS;

export type ErrorTone = "muted" | "warning" | "destructive";

const MUTED_TYPES: ReadonlySet<string> = new Set([
  "client_closed",
  "invalid_request",
  "api_key_limit",
]);
const WARNING_TYPES: ReadonlySet<string> = new Set([
  "proxy",
  "stream",
  "timeout",
  "rate_limit",
  "upstream",
  "refusal",
  "unknown",
]);

/** Three tiers, as in the old UI: anything not muted or warning (unmapped too) is destructive. */
export function errorTypeTone(type: string | undefined): ErrorTone {
  if (type && MUTED_TYPES.has(type)) return "muted";
  if (type && WARNING_TYPES.has(type)) return "warning";
  return "destructive";
}

/**
 * A call the model refused: the account answered (HTTP 200, a success), but the client got a
 * refusal in place of an answer, so the log names it like a failure.
 */
export function isRefused(record: RequestRecord): boolean {
  return record.success && record.errorType === "refusal";
}

/**
 * How many upstream attempts a request took: the count a key holder's row carries, else the
 * admin row's chain plus the attempts the 10-attempt cap dropped (`skipped`, on the last one).
 * 0 when nothing was tried (refused before routing) or the row predates the chain.
 */
export function requestTries(record: RequestRecord): number {
  if (record.tries !== undefined) return record.tries;
  const attempts = record.attempts ?? [];
  return attempts.length + (attempts.at(-1)?.skipped ?? 0);
}

export function isKnownErrorType(type: string | undefined): type is RequestErrorType {
  return type !== undefined && (ERROR_TYPES as readonly string[]).includes(type);
}

export function isKnownEndpoint(endpoint: string | undefined): endpoint is RequestEndpoint {
  return endpoint !== undefined && (ENDPOINTS as readonly string[]).includes(endpoint);
}

/** The path each client API is served on (the Endpoints card lists the same). */
const ENDPOINT_PATHS: Record<RequestEndpoint, string> = {
  claude: "/v1/messages",
  openai: "/v1/chat/completions",
  responses: "/v1/responses",
};

/** A request's API as its path ("/v1/messages"), or the empty dash for an unknown one. */
export function endpointPath(endpoint: string | undefined): string {
  return isKnownEndpoint(endpoint) ? ENDPOINT_PATHS[endpoint] : EMPTY;
}

/**
 * The server sends `first6****last4`; a value without `****` that is longer than 10 characters
 * is masked the same way here, so a raw key never shows. Shorter keys stay in full (server rule).
 */
export function normalizeApiKeyMask(value: string | undefined): string {
  if (!value) return "";
  if (value.includes("****") || value.length <= 10) return value;
  return `${value.slice(0, 6)}****${value.slice(-4)}`;
}

/** In-memory rows (persistent: false) have no id, so they fall back to ts plus position. */
export function rowKey(record: RequestRecord, index: number): string {
  return record.id === undefined ? `${record.ts}-${index}` : String(record.id);
}

/** URL search to API params: defaults applied, empty search and status left out. */
export function toQueryParams(search: RequestsSearch, lang?: Lang): RecentRequestsParams {
  const params: RecentRequestsParams = {
    page: search.page ?? DEFAULT_PAGE,
    pageSize: search.pageSize ?? DEFAULT_PAGE_SIZE,
    sort: search.sort ?? DEFAULT_SORT,
    order: search.order ?? DEFAULT_ORDER,
  };
  const text = search.search?.trim();
  const errorType = text && lang ? errorTypeForSearch(text, lang) : undefined;
  if (errorType) params.errorType = errorType;
  else if (text) params.search = text;
  if (search.status) params.status = search.status;
  if (search.conversation) params.conversation = search.conversation;
  return params;
}

/**
 * The error type a search names by the label the table shows ("Proxy error"), in the page's
 * language or in English. The server matches that type exactly; the raw name ("proxy") stays a
 * plain search, which also finds it in messages.
 */
export function errorTypeForSearch(text: string, lang: Lang): RequestErrorType | undefined {
  const value = text.trim().toLocaleLowerCase();
  if (!value) return undefined;
  for (const type of ERROR_TYPES) {
    const key = `errorType.${type}`;
    for (const label of [translate(lang, "requests", key), translate("en", "requests", key)]) {
      if (label && label !== key && label.toLocaleLowerCase() === value) return type;
    }
  }
  return undefined;
}

/** Drops default values so the URL only carries what the viewer changed. */
export function cleanSearch(search: RequestsSearch): RequestsSearch {
  const out: RequestsSearch = {};
  if (search.page !== undefined && search.page !== DEFAULT_PAGE) out.page = search.page;
  if (search.pageSize !== undefined && search.pageSize !== DEFAULT_PAGE_SIZE) {
    out.pageSize = search.pageSize;
  }
  const text = search.search?.trim();
  if (text) out.search = text;
  if (search.status) out.status = search.status;
  if (search.conversation) out.conversation = search.conversation;
  const sort = search.sort ?? DEFAULT_SORT;
  const order = search.order ?? DEFAULT_ORDER;
  if (sort !== DEFAULT_SORT || order !== DEFAULT_ORDER) {
    out.sort = sort;
    out.order = order;
  }
  return out;
}

/** A newly sorted column starts descending for time and ascending for everything else. */
export function defaultSortDesc(columnId: string): boolean {
  return columnId === "time";
}

export function hasFilters(search: RequestsSearch): boolean {
  return Boolean(search.search?.trim() || search.status || search.conversation);
}

function dateFormat(lang: Lang, withYear: boolean): Intl.DateTimeFormat {
  return dateTimeFormat(
    lang,
    withYear ? { dateStyle: "medium" } : { month: "short", day: "numeric" },
  );
}

/** Date line of the Time column: "Nov 3" this year, "Nov 3, 2025" for older rows. */
export function formatRowDate(unixSec: number, lang: Lang, now: Date = new Date()): string {
  const date = unixToDate(unixSec);
  return dateFormat(lang, date.getFullYear() !== now.getFullYear()).format(date);
}

/**
 * When a conversation ran: "From Nov 15, 2026, 1:05 PM to 1:40 PM". The end shows its date too
 * when it falls on another day, and a conversation within one minute is just its date and time.
 */
export function conversationSpan(
  firstTs: number,
  lastTs: number,
  t: TFunction,
  lang?: Lang,
): string {
  const first = formatDateTime(firstTs, lang);
  const lastFull = formatDateTime(lastTs, lang);
  if (lastFull === first) return first;
  const sameDay = unixToDate(firstTs).toDateString() === unixToDate(lastTs).toDateString();
  return t("conversation.span", { first, last: sameDay ? formatTime(lastTs, lang) : lastFull });
}
