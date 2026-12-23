import {
  ArrowRight02Icon,
  Cancel01Icon,
  DatabaseAddIcon,
  DatabaseIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import type { JSX, ReactNode } from "react";
import { CopyButton } from "@/components/shared/copy-button";
import { CreditAmount } from "@/components/shared/credit-amount";
import { RelativeTime } from "@/components/shared/relative-time";
import { Badge } from "@/components/ui/badge";
import { Meter, MeterIndicator, MeterTrack } from "@/components/ui/meter";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import type { RequestRecord } from "@/lib/api/types";
import {
  belowStep,
  EMPTY,
  formatCompact,
  formatCredits,
  formatCreditsExact,
  formatDecimal,
  formatDurationMs,
  formatFraction,
  formatNumber,
  formatTime,
  roundsToZero,
  unixToDate,
} from "@/lib/format";
import { type Lang, useT } from "@/lib/i18n";
import { useMaskText } from "@/lib/privacy";
import { cn } from "@/lib/utils";
import { requestProxyText } from "./proxy-failure";
import {
  type ErrorTone,
  errorTypeTone,
  formatRowDate,
  isKnownErrorType,
  isRefused,
} from "./request-model";

export function Muted({ children = EMPTY }: { children?: string }): JSX.Element {
  return <span className="text-muted-foreground">{children}</span>;
}

function useStatusText(record: RequestRecord): string {
  const { t } = useT("requests");
  if (isRefused(record)) return t("errorType.refusal");
  if (record.success) return t("ok");
  return record.status ? `${t("fail")} ${String(record.status)}` : t("fail");
}

const STATUS_NODE = {
  success: "bg-success-surface text-success-foreground",
  refused: "bg-warning-surface text-warning-foreground",
  failed: "bg-error-surface text-destructive-foreground",
} as const;

export function StatusNode({ record }: { record: RequestRecord }): JSX.Element {
  const label = useStatusText(record);
  const status = isRefused(record) ? "refused" : record.success ? "success" : "failed";
  return (
    <span
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded-full",
        STATUS_NODE[status],
      )}
      data-slot="request-status"
      data-status={status}
    >
      <HugeiconsIcon
        aria-hidden="true"
        className="size-3"
        icon={status === "success" ? Tick02Icon : Cancel01Icon}
        strokeWidth={2.5}
      />
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function Rail({ variant }: { variant: "table" | "card" }): JSX.Element {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-y-0 inset-s-6.5 flex w-px flex-col"
      data-slot="request-rail"
    >
      <span className={cn("w-px bg-border", variant === "table" ? "flex-1" : "h-3.5")} />
      <span className="h-7 shrink-0" />
      <span className="w-px flex-1 bg-border" />
    </span>
  );
}

export function whenText(ts: number, lang: Lang, now: Date = new Date()): string {
  return unixToDate(ts).toDateString() === now.toDateString()
    ? formatTime(ts, lang)
    : formatRowDate(ts, lang, now);
}

export function WhenStack({
  record,
  children,
}: {
  record: RequestRecord;
  children?: ReactNode;
}): JSX.Element {
  const { lang } = useT("requests");
  return (
    <span className="flex min-w-0 flex-col gap-1">
      <RelativeTime style="narrow" value={record.ts} />
      {record.ts ? (
        <span className="text-meta text-muted-foreground tabular-nums">
          {whenText(record.ts, lang)}
        </span>
      ) : null}
      {children}
    </span>
  );
}

export function WhenInline({ record }: { record: RequestRecord }): JSX.Element {
  const { lang } = useT("requests");
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <RelativeTime style="narrow" value={record.ts} />
      {record.ts ? (
        <span className="font-normal text-muted-foreground text-xs tabular-nums">
          {whenText(record.ts, lang)}
        </span>
      ) : null}
    </span>
  );
}

interface TokenParts {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
}

function tokenParts(record: RequestRecord): TokenParts {
  return {
    input: record.inTokens,
    output: record.outTokens,
    cacheRead: record.cacheReadTokens,
    cacheWrite: record.cacheWriteTokens,
    total: record.inTokens + record.outTokens,
  };
}

export function usedNoTokens(record: RequestRecord): boolean {
  const parts = tokenParts(record);
  return !record.success && parts.total + parts.cacheRead + parts.cacheWrite === 0;
}

function TokenBar({
  record,
  className,
}: {
  record: RequestRecord;
  className?: string;
}): JSX.Element {
  const { input, output, cacheRead } = tokenParts(record);
  const read = Math.min(cacheRead, input);
  const parts = [
    { key: "input", value: input - read, className: "bg-chart-1" },
    { key: "cacheRead", value: read, className: "bg-chart-1/40" },
    { key: "output", value: output, className: "bg-chart-2" },
  ];
  return (
    <span
      aria-hidden="true"
      className={cn("flex h-1.5 overflow-hidden rounded-full bg-chart-grid", className)}
      data-slot="token-bar"
    >
      {parts.map((part) =>
        part.value > 0 ? (
          <span
            className={cn("h-full min-w-0.5 basis-0", part.className)}
            data-part={part.key}
            key={part.key}
            style={{ flexGrow: part.value }}
          />
        ) : null,
      )}
    </span>
  );
}

function FigureIcon({ icon }: { icon: IconSvgElement }): JSX.Element {
  return (
    <HugeiconsIcon
      aria-hidden="true"
      className="size-3 shrink-0 text-muted-foreground/70"
      icon={icon}
    />
  );
}

export function TokenFigures({
  record,
  className,
}: {
  record: RequestRecord;
  className?: string;
}): JSX.Element {
  const { t, lang } = useT();
  const { input, output, cacheRead, cacheWrite } = tokenParts(record);
  return (
    <span
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-meta text-muted-foreground tabular-nums leading-none",
        className,
      )}
      data-slot="token-figures"
    >
      <span className="flex shrink-0 items-center gap-1 whitespace-nowrap">
        <span className="sr-only">{t("tokens.in")}</span>
        <span>{formatCompact(input, lang)}</span>
        <FigureIcon icon={ArrowRight02Icon} />
        <span className="sr-only">{t("tokens.out")}</span>
        <span>{formatCompact(output, lang)}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1 whitespace-nowrap">
        <FigureIcon icon={DatabaseIcon} />
        <span className="sr-only">{t("tokens.cacheRead")}</span>
        <span>{formatCompact(cacheRead, lang)}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1 whitespace-nowrap">
        <FigureIcon icon={DatabaseAddIcon} />
        <span className="sr-only">{t("tokens.cacheWrite")}</span>
        <span>{formatCompact(cacheWrite, lang)}</span>
      </span>
    </span>
  );
}

export function TokenTotalBar({
  record,
  className,
}: {
  record: RequestRecord;
  className?: string;
}): JSX.Element {
  const { t, lang } = useT();
  const { total } = tokenParts(record);
  return (
    <span className={cn("flex min-w-0 items-center gap-2", className)}>
      <span className="min-w-10 shrink-0 font-medium tabular-nums">
        <span className="sr-only">{t("tokens.total")} </span>
        {formatCompact(total, lang)}
      </span>
      <TokenBar className="min-w-8 flex-1" record={record} />
    </span>
  );
}

export function TokenUsage({
  record,
  className,
}: {
  record: RequestRecord;
  className?: string;
}): JSX.Element {
  const { t, lang } = useT();
  if (usedNoTokens(record)) return <Muted />;
  const { input, output, cacheRead, cacheWrite, total } = tokenParts(record);
  const rows: [string, number][] = [
    [t("tokens.in"), input],
    [t("tokens.out"), output],
    [t("tokens.cacheRead"), cacheRead],
    [t("tokens.cacheWrite"), cacheWrite],
    [t("tokens.total"), total],
  ];
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className={cn("flex min-w-0 flex-col gap-1.5 text-left", className)}
            data-slot="token-usage"
          />
        }
      >
        <TokenTotalBar record={record} />
        <TokenFigures record={record} />
      </TooltipTrigger>
      <TooltipPopup>
        <dl className="grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5 py-0.5">
          {rows.map(([label, value]) => (
            <div className="contents" key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-right tabular-nums">{formatNumber(value, lang)}</dd>
            </div>
          ))}
        </dl>
      </TooltipPopup>
    </Tooltip>
  );
}

export function CreditsChip({ record }: { record: RequestRecord }): JSX.Element {
  const { t, lang } = useT("requests");
  if (!record.success && record.credits === 0) return <Muted />;
  const unit = <span className="text-meta text-muted-foreground">{t("creditsUnit")}</span>;
  if (roundsToZero(record.credits, 2)) {
    return (
      <span className="inline-flex items-baseline gap-1 whitespace-nowrap tabular-nums">
        <span className="font-semibold">
          <CreditAmount value={record.credits} />
        </span>
        {unit}
      </span>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span className="inline-flex items-baseline gap-1 whitespace-nowrap tabular-nums" />
        }
      >
        <span className="font-semibold">{formatCredits(record.credits, 2, lang)}</span>
        {unit}
      </TooltipTrigger>
      <TooltipPopup>
        {formatCreditsExact(record.credits, lang)} {t("creditsUnit")}
      </TooltipPopup>
    </Tooltip>
  );
}

export function DurationChip({ record }: { record: RequestRecord }): JSX.Element {
  const { t, lang } = useT("requests");
  const text = formatDurationMs(record.durationMs, Boolean(record.endpoint), lang);
  if (text === EMPTY) return <Muted />;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className="whitespace-nowrap text-muted-foreground tabular-nums"
            data-slot="duration"
          />
        }
      >
        {text}
      </TooltipTrigger>
      <TooltipPopup>
        {t("durationExact", { n: formatNumber(Math.round(record.durationMs ?? 0), lang) })}
      </TooltipPopup>
    </Tooltip>
  );
}

export function outputSpeed(record: RequestRecord): number | undefined {
  const ms = record.durationMs ?? 0;
  if (!record.success || record.outTokens <= 0 || !(ms > 0)) return undefined;
  return record.outTokens / (ms / 1000);
}

export function SpeedChip({ record }: { record: RequestRecord }): JSX.Element {
  const { t, lang } = useT("requests");
  const speed = outputSpeed(record);
  if (speed === undefined) return <Muted />;
  const value =
    speed >= 10
      ? formatNumber(Math.round(speed), lang)
      : roundsToZero(speed, 1)
        ? belowStep(1, lang)
        : formatDecimal(speed, 1, lang);
  return (
    <span className="whitespace-nowrap text-muted-foreground tabular-nums" data-slot="output-speed">
      {t("speed.value", { n: value })}
    </span>
  );
}

// Cache read is part of the input (proxy/cache_stats.go), so divide by input alone.
export function cacheHitShare(record: RequestRecord): number | undefined {
  if (!(record.inTokens > 0)) return undefined;
  return Math.min(Math.max(record.cacheReadTokens, 0) / record.inTokens, 1);
}

export function CacheHit({
  record,
  labelled = false,
}: {
  record: RequestRecord;
  labelled?: boolean;
}): JSX.Element {
  const { t, lang } = useT("requests");
  const share = cacheHitShare(record);
  if (share === undefined) return <Muted />;
  const text =
    share > 0 && share < 0.005
      ? `<${formatFraction(0.01, 0, lang)}`
      : formatFraction(share, 0, lang);
  return (
    <span className="inline-flex items-center gap-2 tabular-nums" data-slot="cache-hit">
      <span className={cn(!labelled && "sr-only", "text-muted-foreground")}>{t("cacheHit")}</span>
      <span className="min-w-8 font-medium">{text}</span>
      <Meter aria-hidden="true" className="w-12 shrink-0" max={1} min={0} value={share}>
        <MeterTrack>
          <MeterIndicator />
        </MeterTrack>
      </Meter>
    </span>
  );
}

export function shortRequestId(id: string): string {
  return id.length > 9 ? `${id.slice(0, 8)}…` : id;
}

export function RequestIdCopy({ record }: { record: RequestRecord }): JSX.Element {
  const { t } = useT("requests");
  const id = record.requestId;
  if (!id) return <Muted />;
  return (
    <span className="inline-flex items-center gap-0.5" data-slot="request-id">
      <Tooltip>
        <TooltipTrigger
          render={<span className="font-mono text-meta text-muted-foreground" translate="no" />}
        >
          <span className="sr-only">{t("requestId")} </span>
          {shortRequestId(id)}
        </TooltipTrigger>
        <TooltipPopup className="font-mono">{id}</TooltipPopup>
      </Tooltip>
      <CopyButton label={t("copyRequestId")} size="icon-xs" value={id} />
    </span>
  );
}

const ERROR_BADGE = {
  muted: "neutral",
  warning: "warning",
  destructive: "destructive",
} as const satisfies Record<ErrorTone, "neutral" | "warning" | "destructive">;

export function ErrorPill({
  record,
  status = true,
}: {
  record: RequestRecord;
  status?: boolean;
}): JSX.Element {
  const { t } = useT("requests");
  const type = record.errorType;
  const label = type ? (isKnownErrorType(type) ? t(`errorType.${type}`) : type) : t("fail");
  return (
    <Badge data-tone={errorTypeTone(type)} size="sm" tone={ERROR_BADGE[errorTypeTone(type)]}>
      {label}
      {status && !record.success && record.status ? ` · ${String(record.status)}` : ""}
    </Badge>
  );
}

function useErrorMessage(record: RequestRecord): { text: string; raw: string } {
  const { t } = useT("requests");
  const maskText = useMaskText();
  const raw = maskText(record.message) || t("noErrorMessage");
  return { text: requestProxyText(record, t) ?? raw, raw };
}

export function ErrorMessage({
  record,
  className,
}: {
  record: RequestRecord;
  className?: string;
}): JSX.Element {
  const { text, raw } = useErrorMessage(record);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className={cn("block max-w-full truncate text-meta text-muted-foreground", className)}
            data-slot="error-message"
          />
        }
      >
        {text}
      </TooltipTrigger>
      <TooltipPopup className="max-w-sm whitespace-pre-wrap wrap-break-word">{raw}</TooltipPopup>
    </Tooltip>
  );
}
