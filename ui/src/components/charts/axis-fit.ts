import { scaleLinear } from "d3-scale";
import { numberFormat } from "@/lib/format";
import type { Lang } from "@/lib/i18n";
import type { ChartLabelCount } from "./responsive-chart-label-count";
import { tickLabels } from "./y-axis-ticks";
import { resolveBarValueDomain } from "./y-domain-utils";

// YAxis tick label is mono text-2xs: about this many px per character.
const TICK_CHAR_PX = 6.8;
const TICK_GAP_PX = 10;

export function rightAxisMargin(peak: number, min: number, lang?: Lang): number {
  const top = peak * 1.25;
  const labels =
    top >= 1000
      ? [numberFormat(lang, { notation: "compact", maximumFractionDigits: 1 }).format(top)]
      : tickLabels(barValueTicks(peak), true, undefined, lang);
  const widest = Math.max(...labels.map((label) => label.length));
  return Math.max(min, Math.ceil(widest * TICK_CHAR_PX) + TICK_GAP_PX);
}

function barValueTicks(peak: number): number[] {
  return scaleLinear()
    .domain(resolveBarValueDomain({ minValue: 0, maxValue: peak }))
    .nice()
    .ticks(4);
}

export function dateLabelCount(labels: readonly string[]): ChartLabelCount {
  const long = labels.some((label) => label.length > 8);
  return { base: long ? 2 : 3, sm: 4, md: 6 };
}
