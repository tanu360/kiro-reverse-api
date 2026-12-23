import type {
  ApiKeyUsageEntry,
  ApiKeyUsageResponse,
  ApiKeyUsageTotals,
} from "@/lib/api/api-key-usage";

export type UsageMetric = "requests" | "tokens" | "credits";
export const SHEET_METRICS: readonly UsageMetric[] = ["requests", "tokens", "credits"];

export const EMPTY_TOTALS: ApiKeyUsageTotals = {
  requests: 0,
  succeeded: 0,
  failed: 0,
  inTokens: 0,
  outTokens: 0,
  tokens: 0,
  credits: 0,
};

export function entryRef(entry: Pick<ApiKeyUsageEntry, "id" | "kind">): string {
  return entry.kind === "key" || entry.kind === "deleted"
    ? `${entry.kind}:${entry.id}`
    : entry.kind;
}

export function keyEntryRef(id: string): string {
  return `key:${id}`;
}

export function findEntry(
  data: ApiKeyUsageResponse | undefined,
  ref: string,
): ApiKeyUsageEntry | undefined {
  return data?.keys.find((entry) => entryRef(entry) === ref);
}

interface UsageBar {
  start: number;
  primary: number;
  secondary: number;
}

export function seriesBars(
  data: ApiKeyUsageResponse,
  entry: ApiKeyUsageEntry | undefined,
  metric: UsageMetric,
): UsageBar[] {
  return data.buckets.map((start, index) => {
    const totals = entry?.series[index] ?? EMPTY_TOTALS;
    if (metric === "tokens") {
      return { start, primary: totals.inTokens, secondary: totals.outTokens };
    }
    if (metric === "credits") return { start, primary: totals.credits, secondary: 0 };
    return { start, primary: totals.succeeded, secondary: totals.failed };
  });
}
