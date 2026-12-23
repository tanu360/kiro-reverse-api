import { keepPreviousData, queryOptions } from "@tanstack/react-query";
import { apiRequest } from "./client";
import { queryKeys } from "./query-keys";
import type { RecentRequestsParams, RecentRequestsResponse, RequestRecord } from "./types";

async function getRecentRequests(
  params: RecentRequestsParams,
  signal?: AbortSignal,
): Promise<RecentRequestsResponse> {
  const res = await apiRequest<RecentRequestsResponse>("/observe/recent-requests", {
    signal,
    query: {
      page: params.page,
      pageSize: params.pageSize,
      search: params.search?.trim(),
      status: params.status,
      errorType: params.errorType,
      conversation: params.conversation,
      sort: params.sort,
      order: params.order,
    },
  });
  return { ...res, requests: res.requests ?? [] };
}

export interface RequestCounts {
  success: number;
  failed: number;
  refused?: number;
}

export function requestCountsQuery() {
  return queryOptions({
    queryKey: queryKeys.requests.counts(),
    queryFn: async ({ signal }): Promise<RequestCounts> => {
      const [success, failed, refused] = await Promise.all([
        getRecentRequests({ page: 1, pageSize: 1, status: "success" }, signal),
        getRecentRequests({ page: 1, pageSize: 1, status: "failed" }, signal),
        getRecentRequests({ page: 1, pageSize: 1, status: "refused" }, signal),
      ]);
      return { success: success.total, failed: failed.total, refused: refused.total };
    },
  });
}

export function recentRequestsQuery(params: RecentRequestsParams) {
  return queryOptions({
    queryKey: queryKeys.requests.list(params),
    queryFn: ({ signal }) => getRecentRequests(params, signal),
    placeholderData: keepPreviousData,
  });
}

export interface ConversationTotals {
  requests: number;
  successes: number;
  failures: number;
  failovers: number;
  replays: number;
  inTokens: number;
  outTokens: number;
  cacheReadTokens: number;
  credits: number;
  durationMs: number;
  firstTs: number;
  lastTs: number;
  accounts: string[];
  models: string[];
  accountMoves: number;
}

export interface Conversation {
  id: string;
  turns: RequestRecord[];
  totals: ConversationTotals;
  truncated: boolean;
}

export function conversationQuery(id: string) {
  return queryOptions({
    queryKey: queryKeys.requests.conversation(id),
    queryFn: ({ signal }) =>
      apiRequest<Conversation>(`/observe/conversations/${encodeURIComponent(id)}`, {
        signal,
      }).then((res) => ({
        ...res,
        turns: res.turns ?? [],
      })),
  });
}

interface RequestBody {
  endpoint: string;
  size: number;
  model: string;
  stream: boolean;
  body: string;
}

export function requestBodyQuery(id: number) {
  return queryOptions({
    queryKey: queryKeys.requests.body(id),
    queryFn: ({ signal }) => apiRequest<RequestBody>(`/observe/requests/${id}/body`, { signal }),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export interface ReplayResult {
  status: number;
  contentType: string;
  durationMs: number;
  accountId: string;
  model: string;
  response?: unknown;
  responseText?: string;
  request?: RequestRecord;
}

export function replayRequest(
  id: number,
  body: { accountId: string; model: string },
): Promise<ReplayResult> {
  return apiRequest(`/observe/requests/${id}/replay`, { method: "POST", body });
}
