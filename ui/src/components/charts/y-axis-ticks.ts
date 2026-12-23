import { numberFormat } from "@/lib/format";
import type { Lang } from "@/lib/i18n";

export const Y_AXIS_DEFAULT_TICK_COUNT = 5;

const Y_AXIS_MIN_TICK_COUNT = 1;

const Y_AXIS_MAX_TICK_COUNT = 10;

export function resolveYAxisTickCount(numTicks?: number): number {
  if (numTicks == null || !Number.isFinite(numTicks)) {
    return Y_AXIS_DEFAULT_TICK_COUNT;
  }
  const rounded = Math.round(numTicks);
  if (rounded < Y_AXIS_MIN_TICK_COUNT) {
    return Y_AXIS_MIN_TICK_COUNT;
  }
  if (rounded > Y_AXIS_MAX_TICK_COUNT) {
    return Y_AXIS_MAX_TICK_COUNT;
  }
  return rounded;
}

export function tickLabels(
  values: readonly number[],
  formatLargeNumbers: boolean,
  formatValue?: (value: number) => string,
  lang?: Lang,
): string[] {
  if (formatValue) {
    return values.map(formatValue);
  }
  const step = values.length > 1 ? Math.abs(values[1] - values[0]) : 0;
  const plain = numberFormat(lang, {
    maximumFractionDigits: step > 0 ? Math.max(2, Math.ceil(-Math.log10(step))) : 2,
  });
  const compact = numberFormat(lang, { notation: "compact", maximumFractionDigits: 1 });
  return values.map((value) =>
    (formatLargeNumbers && Math.abs(value) >= 1000 ? compact : plain).format(value),
  );
}
