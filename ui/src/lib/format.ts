import { getActiveLang, intlLocale, type Lang } from "@/lib/i18n";

export const EMPTY = "—";

const numberFormats = new Map<string, Intl.NumberFormat>();
const dateFormats = new Map<string, Intl.DateTimeFormat>();

function locale(lang?: Lang): string {
  return intlLocale(lang ?? getActiveLang());
}

export function numberFormat(lang: Lang | undefined, options: Intl.NumberFormatOptions = {}) {
  const tag = locale(lang);
  const id = `${tag}|${JSON.stringify(options)}`;
  let format = numberFormats.get(id);
  if (!format) {
    format = new Intl.NumberFormat(tag, options);
    numberFormats.set(id, format);
  }
  return format;
}

export function dateTimeFormat(
  lang: Lang | undefined,
  options: Intl.DateTimeFormatOptions = {},
): Intl.DateTimeFormat {
  const tag = locale(lang);
  const id = `${tag}|${JSON.stringify(options)}`;
  let format = dateFormats.get(id);
  if (!format) {
    format = new Intl.DateTimeFormat(tag, options);
    dateFormats.set(id, format);
  }
  return format;
}

const collators = new Map<string, Intl.Collator>();

export function compareText(a: string, b: string, lang?: Lang): number {
  const tag = locale(lang);
  let collator = collators.get(tag);
  if (!collator) {
    collator = new Intl.Collator(tag);
    collators.set(tag, collator);
  }
  return collator.compare(a, b);
}

function finite(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

const listFormats = new Map<string, Intl.ListFormat>();

function listFormat(lang: Lang | undefined, style: "long" | "narrow"): Intl.ListFormat {
  const tag = locale(lang);
  const id = `${tag}|${style}`;
  let format = listFormats.get(id);
  if (!format) {
    format = new Intl.ListFormat(tag, { type: "conjunction", style });
    listFormats.set(id, format);
  }
  return format;
}

const HAN = /\p{Script=Han}/u;
const LATIN_OR_DIGIT = /[\p{Script=Latin}\d]/u;

export function formatList(items: readonly string[], lang?: Lang): string {
  const parts = listFormat(lang, "long").formatToParts(items);
  return parts
    .map((part, index) => {
      if (part.type !== "literal") return part.value;
      const before = parts[index - 1]?.value.at(-1) ?? "";
      const after = parts[index + 1]?.value.at(0) ?? "";
      const lead = LATIN_OR_DIGIT.test(before) && HAN.test(part.value.at(0) ?? "") ? " " : "";
      const trail = LATIN_OR_DIGIT.test(after) && HAN.test(part.value.at(-1) ?? "") ? " " : "";
      return lead + part.value + trail;
    })
    .join("");
}

export function formatItems(items: readonly string[], lang?: Lang): string {
  return listFormat(lang, "narrow").format(items);
}

export function formatNumber(value: number, lang?: Lang): string {
  return numberFormat(lang, { maximumFractionDigits: 0 }).format(Math.trunc(finite(value)));
}

export function formatDecimal(value: number, digits: number, lang?: Lang): string {
  return numberFormat(lang, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(finite(value));
}

export function formatCompact(value: number, lang?: Lang): string {
  const n = finite(value);
  if (Math.abs(n) < 1000) return formatNumber(n, lang);
  return numberFormat(lang, { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

export function formatPercent(part: number, total: number, lang?: Lang): string {
  const denominator = finite(total);
  const ratio = denominator > 0 ? finite(part) / denominator : 0;
  const value = Number.isFinite(ratio) ? ratio : 0;
  return numberFormat(lang, {
    style: "percent",
    maximumFractionDigits: value * 100 >= 10 ? 1 : 2,
  }).format(value);
}

export function formatFraction(fraction: number, digits = 1, lang?: Lang): string {
  return numberFormat(lang, {
    style: "percent",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(finite(fraction));
}

export function roundsToZero(value: number, digits: number): boolean {
  const n = finite(value);
  return n > 0 && n < 0.5 * 10 ** -digits;
}

export function belowStep(digits: number, lang?: Lang): string {
  return `<${formatDecimal(10 ** -digits, digits, lang)}`;
}

export function formatCredits(value: number, digits = 2, lang?: Lang): string {
  if (roundsToZero(value, digits)) return belowStep(digits, lang);
  return formatDecimal(value, digits, lang);
}

export function formatCreditsExact(value: number, lang?: Lang): string {
  return numberFormat(lang, { maximumSignificantDigits: 6 }).format(finite(value));
}

export function formatUsd(value: number, lang?: Lang): string {
  return numberFormat(lang, { style: "currency", currency: "USD" }).format(finite(value));
}

function formatUnit(
  value: number,
  unit: string,
  lang: Lang | undefined,
  digits = 0,
  display: "short" | "narrow" | "long" = "short",
): string {
  return numberFormat(lang, {
    style: "unit",
    unit,
    // CLDR's narrow Japanese units are Latin letters, so use the short ones.
    unitDisplay: display === "narrow" && locale(lang) === "ja-JP" ? "short" : display,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

const BYTE_UNITS = ["KB", "MB", "GB", "TB"] as const;

export function formatBytes(bytes: number, lang?: Lang): string {
  let value = finite(bytes);
  if (Math.abs(value) < 1024) return `${formatNumber(value, lang)}\u00a0B`;
  let unit: (typeof BYTE_UNITS)[number] = "KB";
  for (const next of BYTE_UNITS) {
    unit = next;
    value /= 1024;
    // Round first so 1023.96 KB becomes 1.0 MB instead of "1,024.0 KB".
    if (Math.abs(Math.round(value * 10) / 10) < 1024) break;
  }
  return `${formatDecimal(value, 1, lang)}\u00a0${unit}`;
}

export function formatDurationMs(
  ms: number | undefined,
  hasEndpoint: boolean,
  lang?: Lang,
): string {
  const value = ms ?? 0;
  if (!Number.isFinite(value) || (!value && !hasEndpoint)) return EMPTY;
  if (value < 1000) return formatUnit(Math.round(value), "millisecond", lang, 0, "narrow");
  const seconds = value / 1000;
  const digits = seconds < 10 ? 2 : 1;
  const shown = Math.round(seconds * 10 ** digits) / 10 ** digits;
  if (shown < 60) return formatUnit(shown, "second", lang, shown < 10 ? 2 : 1, "narrow");
  return formatDuration(seconds, lang);
}

type UnitDisplay = "narrow" | "long";

function joinUnits(
  parts: [number, string][],
  lang: Lang | undefined,
  display: UnitDisplay = "narrow",
): string {
  return parts.map(([value, unit]) => formatUnit(value, unit, lang, 0, display)).join(" ");
}

const DURATION_UNITS: readonly [string, number][] = [
  ["day", 86_400],
  ["hour", 3600],
  ["minute", 60],
  ["second", 1],
];

export function formatDuration(
  seconds: number,
  lang?: Lang,
  display: UnitDisplay = "narrow",
  units = 2,
): string {
  let rest = Math.max(0, Math.round(finite(seconds)));
  const parts: [number, string][] = [];
  let left = units;
  for (const [unit, size] of DURATION_UNITS) {
    const value = Math.floor(rest / size);
    rest -= value * size;
    if (parts.length === 0) {
      if (value > 0 || size === 1) {
        parts.push([value, unit]);
        left -= 1;
      }
    } else {
      if (left <= 0) break;
      left -= 1;
      if (value > 0) parts.push([value, unit]);
    }
  }
  return joinUnits(parts, lang, display);
}

export function unixToDate(unixSec: number): Date {
  return new Date(unixSec * 1000);
}

export function formatDate(unixSec: number, lang?: Lang): string {
  return dateTimeFormat(lang, { dateStyle: "medium" }).format(unixToDate(finite(unixSec)));
}

export function formatDateTime(unixSec: number, lang?: Lang): string {
  return dateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" }).format(
    unixToDate(finite(unixSec)),
  );
}

export function formatTime(unixSec: number, lang?: Lang): string {
  return dateTimeFormat(lang, { timeStyle: "short" }).format(unixToDate(finite(unixSec)));
}

export function formatClockTime(date: Date, lang?: Lang): string {
  return dateTimeFormat(lang, { timeStyle: "medium" }).format(date);
}

const RELATIVE_STEPS: readonly [Intl.RelativeTimeFormatUnit, number, number][] = [
  ["second", 1, 60],
  ["minute", 60, 60],
  ["hour", 3600, 24],
  ["day", 86_400, 30],
  ["month", 86_400 * 30, 12],
  ["year", 86_400 * 365, Number.POSITIVE_INFINITY],
];

type RelativeTimeStyle = "long" | "short" | "narrow";

const relativeFormats = new Map<string, Intl.RelativeTimeFormat>();

function relativeTimeFormat(lang: Lang | undefined, style: RelativeTimeStyle) {
  const tag = locale(lang);
  const id = `${tag}|${style}`;
  let format = relativeFormats.get(id);
  if (!format) {
    format = new Intl.RelativeTimeFormat(tag, { numeric: "auto", style });
    relativeFormats.set(id, format);
  }
  return format;
}

export function formatRelativeTime(
  unixSec: number,
  lang?: Lang,
  nowMs: number = Date.now(),
  style: RelativeTimeStyle = "long",
): string {
  const diff = finite(unixSec) - nowMs / 1000;
  const [unit, size] =
    RELATIVE_STEPS.find(([, size, limit]) => Math.abs(Math.round(diff / size)) < limit) ??
    RELATIVE_STEPS[0];
  return relativeTimeFormat(lang, style).format(Math.round(diff / size), unit);
}
