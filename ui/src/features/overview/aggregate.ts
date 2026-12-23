import type { HeatmapCell, ModelMixEntry } from "@/lib/api/types";
import type { OverviewRange } from "@/routes/-search";

export type HeatmapRange = Exclude<OverviewRange, "all">;

export const RANGE_WINDOWS: Readonly<
  Record<HeatmapRange, { windowMin: number; bucketMin: number }>
> = {
  "1h": { windowMin: 60, bucketMin: 2 },
  "6h": { windowMin: 360, bucketMin: 5 },
  "24h": { windowMin: 1440, bucketMin: 15 },
};

export const HOUR_PAIR_WINDOW = 120;
export const HOUR = 60;

export interface TrafficPoint {
  date: Date;
  succeeded: number;
  failed: number;
  previous?: number;
}

export type CellValue = (cell: HeatmapCell) => number;

const requests: CellValue = (cell) => cell.reqs;

export function bucketGlobal(
  cells: readonly HeatmapCell[],
  nowUnix: number,
  bucketMin: number,
  windowMin: number = cells.length,
): TrafficPoint[] {
  const size = Math.max(1, Math.floor(bucketMin));
  const count = Math.ceil(Math.max(0, windowMin) / size);
  const points = Array.from({ length: count }, (_, index) => {
    const oldestOffset = (count - index) * size - 1;
    return {
      date: new Date((nowUnix - oldestOffset * 60) * 1000),
      succeeded: 0,
      failed: 0,
    };
  });
  for (const cell of cells) {
    const bucket = Math.floor(cell.offset / size);
    if (cell.offset < 0 || bucket >= count) continue;
    const point = points[count - 1 - bucket];
    point.failed += cell.failures;
    point.succeeded += Math.max(0, cell.reqs - cell.failures);
  }
  return points;
}

// The proxy counts retries apart from requests; they are not part of `reqs`.
export function bucketRetries(
  cells: readonly HeatmapCell[],
  bucketMin: number,
  windowMin: number,
): number[] {
  const size = Math.max(1, Math.floor(bucketMin));
  const count = Math.ceil(Math.max(0, windowMin) / size);
  const retries = Array.from({ length: count }, () => 0);
  for (const cell of cells) {
    const bucket = Math.floor(cell.offset / size);
    if (cell.offset < 0 || bucket >= count) continue;
    retries[count - 1 - bucket] += cell.retries ?? 0;
  }
  return retries;
}

export function withPreviousWindow(
  cells: readonly HeatmapCell[],
  nowUnix: number,
  bucketMin: number,
  windowMin: number,
): TrafficPoint[] {
  const current = bucketGlobal(cells, nowUnix, bucketMin, windowMin);
  const earlier = cells
    .filter((cell) => cell.offset >= windowMin && cell.offset < 2 * windowMin)
    .map((cell) => ({ ...cell, offset: cell.offset - windowMin }));
  const previous = bucketGlobal(earlier, nowUnix, bucketMin, windowMin);
  return current.map((point, index) => ({ ...point, previous: previous[index]?.succeeded ?? 0 }));
}

interface HourDelta {
  current: number;
  previous: number;
  delta: number | null;
}

export function hourDelta(cells: readonly HeatmapCell[], value: CellValue = requests): HourDelta {
  let current = 0;
  let previous = 0;
  for (const cell of cells) {
    if (cell.offset < 0) continue;
    if (cell.offset < HOUR) current += value(cell);
    else if (cell.offset < 2 * HOUR) previous += value(cell);
  }
  return { current, previous, delta: previous === 0 ? null : (current - previous) / previous };
}

interface ModelSlice {
  label: string;
  value: number;
  maxValue: number;
}

export type MixSource = Pick<ModelMixEntry, "model" | "reqs" | "credits">;

export function modelSlices(
  models: readonly MixSource[],
  limit: number,
  otherLabel: string,
  by?: "credits" | "reqs",
): { slices: ModelSlice[]; total: number; metric: "credits" | "reqs" } {
  const totalCredits = models.reduce((sum, m) => sum + m.credits, 0);
  const metric = by ?? (totalCredits > 0 ? "credits" : "reqs");
  const metricOf = (m: MixSource) => (metric === "credits" ? m.credits : m.reqs);
  const sorted = [...models].sort((a, b) => metricOf(b) - metricOf(a));
  const total = metric === "credits" ? totalCredits : models.reduce((sum, m) => sum + m.reqs, 0);
  const slices: ModelSlice[] = sorted
    .slice(0, limit)
    .map((m) => ({ label: m.model, value: metricOf(m), maxValue: total }));
  const rest = sorted.slice(limit).reduce((sum, m) => sum + metricOf(m), 0);
  if (sorted.length > limit) slices.push({ label: otherLabel, value: rest, maxValue: total });
  return { slices, total, metric };
}

export function busyAccounts<T extends { cells: readonly HeatmapCell[] }>(
  accounts: readonly T[],
  windowMin: number,
  limit: number,
): T[] {
  return accounts
    .filter((account) =>
      account.cells.some(
        (cell) => cell.offset < windowMin && (cell.reqs > 0 || (cell.retries ?? 0) > 0),
      ),
    )
    .slice(0, Math.max(0, limit));
}
