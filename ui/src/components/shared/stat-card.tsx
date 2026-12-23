import { numberFormat } from "@/lib/format";
import type { Lang } from "@/lib/i18n";

type StatTrendPlacement = "inline" | "aside";

export const STAT_TREND_HEIGHT: Record<StatTrendPlacement, number> = { inline: 28, aside: 48 };

function roundDelta(fraction: number): number {
  return Math.round(fraction * 1000) / 1000;
}

export function formatDelta(fraction: number, lang?: Lang): string {
  const rounded = roundDelta(fraction);
  // Intl writes a hyphen for negatives; use a true minus sign.
  return numberFormat(lang, {
    style: "percent",
    maximumFractionDigits: 1,
    signDisplay: "exceptZero",
  })
    .format(rounded)
    .replace("-", "\u2212");
}
