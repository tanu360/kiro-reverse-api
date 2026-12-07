import { numberFormat } from "@/lib/format";
import type { Lang } from "@/lib/i18n";

type StatTrendPlacement = "inline" | "aside";

/** The trend slot's height in px per placement, for a sparkline's `height`. */
export const STAT_TREND_HEIGHT: Record<StatTrendPlacement, number> = { inline: 28, aside: 48 };

/** The change as shown: to a tenth of a percent, so the tone and the text agree on "0%". */
function roundDelta(fraction: number): number {
  return Math.round(fraction * 1000) / 1000;
}

/** 0.125 -> "+12.5%", -0.2 -> "-20%", 0 -> "0%" (in the UI language's number format). */
export function formatDelta(fraction: number, lang?: Lang): string {
  const rounded = roundDelta(fraction);
  // Intl writes a hyphen for the sign; a fall reads as a true minus sign, as wide as the plus.
  return numberFormat(lang, {
    style: "percent",
    maximumFractionDigits: 1,
    signDisplay: "exceptZero",
  })
    .format(rounded)
    .replace("-", "\u2212");
}
