import { dateTimeFormat } from "./format";
import type { Lang } from "./i18n";

export type TimeBucket = "hour" | "day" | "week" | "month" | "year";

const DAY_SECONDS = 86_400;

// Use the server's bucket offset, read as UTC, so DST never gives two bars one label.
function wallClock(start: number, tzOffset: number): Date {
  return new Date((start + tzOffset * 60) * 1000);
}

export function bucketLabel(
  start: number,
  bucket: TimeBucket,
  tzOffset: number,
  lang: Lang,
): string {
  let options: Intl.DateTimeFormatOptions;
  if (bucket === "hour") options = { timeStyle: "short", timeZone: "UTC" };
  else if (bucket === "month") options = { month: "short", year: "numeric", timeZone: "UTC" };
  else if (bucket === "year") options = { year: "numeric", timeZone: "UTC" };
  else options = { month: "short", day: "numeric", timeZone: "UTC" };
  return dateTimeFormat(lang, options).format(wallClock(start, tzOffset));
}

export function bucketTitle(
  start: number,
  bucket: TimeBucket,
  bucketSeconds: number,
  tzOffset: number,
  lang: Lang,
): string {
  const date = wallClock(start, tzOffset);
  if (bucket === "hour") {
    return `${bucketLabel(start, bucket, tzOffset, lang)}–${bucketLabel(start + bucketSeconds, bucket, tzOffset, lang)}`;
  }
  if (bucket === "week") {
    const format = dateTimeFormat(lang, {
      year: "numeric",
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
    return format.formatRange(date, wallClock(start + 6 * DAY_SECONDS, tzOffset));
  }
  if (bucket === "month") {
    return dateTimeFormat(lang, { month: "long", year: "numeric", timeZone: "UTC" }).format(date);
  }
  if (bucket === "year") return bucketLabel(start, bucket, tzOffset, lang);
  return dateTimeFormat(lang, {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}
