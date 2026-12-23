import { queryOptions } from "@tanstack/react-query";
import type { TimeBucket } from "../time-buckets";
import { browserTzOffset } from "./api-key-usage";
import { apiRequest } from "./client";
import { queryKeys } from "./query-keys";
import type {
  HeatmapCell,
  HeatmapData,
  HeatmapResponse,
  ModelMixEntry,
  ModelMixResponse,
  ObserveOverview,
} from "./types";

function getObserveOverview(): Promise<ObserveOverview> {
  return apiRequest("/observe/overview");
}

interface HeatmapParams {
  scope?: "global" | "all";
  top?: number;
  bucketMin?: number;
}

function densify(cells: readonly HeatmapCell[], count: number): HeatmapCell[] {
  const dense: HeatmapCell[] = Array.from({ length: count }, (_, offset) => ({
    offset,
    reqs: 0,
    failures: 0,
  }));
  for (const cell of cells) {
    if (cell.offset >= 0 && cell.offset < count) dense[cell.offset] = cell;
  }
  return dense;
}

async function getAccountHeatmap(
  windowMin: number,
  params: HeatmapParams = {},
): Promise<HeatmapData> {
  const res = await apiRequest<HeatmapResponse>("/observe/account-heatmap", {
    query: {
      windowMin,
      sparse: 1,
      scope: params.scope === "global" ? "global" : undefined,
      top: params.top && params.top > 0 ? params.top : undefined,
      bucketMin: params.bucketMin && params.bucketMin > 1 ? params.bucketMin : undefined,
    },
  });
  const bucketMin = Math.max(1, res.bucketMin ?? 1);
  const count = Math.ceil(res.windowMin / bucketMin);
  return {
    ...res,
    bucketMin,
    global: { ...res.global, cells: densify(res.global.cells ?? [], count) },
    accounts: (res.accounts ?? []).map((row) => ({
      ...row,
      cells: densify(row.cells ?? [], count),
    })),
  };
}

async function getModelMix(): Promise<ModelMixEntry[]> {
  const res = await apiRequest<ModelMixResponse>("/observe/model-mix");
  return res.models ?? [];
}

const OVERVIEW_POLL_MS = 60_000;

export function observeOverviewQuery() {
  return queryOptions({
    queryKey: queryKeys.observe.overview(),
    queryFn: getObserveOverview,
    refetchInterval: OVERVIEW_POLL_MS,
  });
}

export function heatmapQuery(windowMin: number, options?: { live?: boolean } & HeatmapParams) {
  const { live = true, ...params } = options ?? {};
  return queryOptions({
    queryKey: queryKeys.observe.heatmap(windowMin, params),
    queryFn: () => getAccountHeatmap(windowMin, params),
    ...(live ? {} : { meta: { liveRefresh: false }, refetchInterval: 60_000 }),
  });
}

export function modelMixQuery() {
  return queryOptions({
    queryKey: queryKeys.observe.modelMix(),
    queryFn: getModelMix,
  });
}

export interface TrafficCounts {
  succeeded: number;
  failed: number;
  retried: number;
}

export interface TrafficHistoryResponse {
  range: "all";
  bucket: Exclude<TimeBucket, "hour">;
  bucketSeconds: number;
  tzOffset: number;
  from: number;
  to: number;
  nowUnix: number;
  buckets: number[];
  series: TrafficCounts[];
  totals: TrafficCounts;
  earlier?: TrafficCounts;
}

function getTrafficHistory(tzOffset: number): Promise<TrafficHistoryResponse> {
  return apiRequest("/observe/traffic-history", { query: { tzOffset } });
}

export function trafficHistoryQuery(tzOffset = browserTzOffset()) {
  return queryOptions({
    queryKey: queryKeys.observe.trafficHistory(tzOffset),
    queryFn: () => getTrafficHistory(tzOffset),
    meta: { liveRefresh: false },
    refetchInterval: 300_000,
  });
}
