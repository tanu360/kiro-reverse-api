import {
  AlertCircleIcon,
  CoinsDollarIcon,
  Infinity01Icon,
  Route01Icon,
  TokenCircleIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { JSX, ReactNode } from "react";
import { CardFooter } from "@/components/ui/card";
import { Meter, MeterIndicator, type MeterTone, MeterTrack } from "@/components/ui/meter";
import { Skeleton } from "@/components/ui/skeleton";
import { limitTone } from "@/features/api/api-key-form";
import { MODEL_COLORS } from "@/features/overview/colors";
import {
  Delta,
  type FailurePill,
  FailurePills,
  KPI_GRID_CLASS,
  KpiCard,
  KpiSparkline,
  type Part,
  SegmentBar,
} from "@/features/overview/kpi-cards";
import type { ApiKeyUsageEntry, ApiKeyUsageTotals } from "@/lib/api/api-key-usage";
import type { UserKey, UserUsage, UserUsageRange } from "@/lib/api/user-panel";
import {
  EMPTY,
  formatCompact,
  formatCredits,
  formatFraction,
  formatNumber,
  formatPercent,
  numberFormat,
} from "@/lib/format";
import { type Lang, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type Metric = "requests" | "failed" | "credits" | "tokens";

const TREND_COLOR: Partial<Record<Metric, string>> = {
  credits: MODEL_COLORS[3],
  tokens: MODEL_COLORS[2],
};

const MAX_PILLS = 24;

function formatMetric(metric: Metric, value: number, lang: Lang): string {
  if (metric === "credits") return formatCredits(value, 2, lang);
  if (metric === "tokens") return formatCompact(value, lang);
  return formatNumber(value, lang);
}

export function mergePills(pills: readonly FailurePill[], max = MAX_PILLS): FailurePill[] {
  if (pills.length <= max) return [...pills];
  const run = Math.ceil(pills.length / max);
  const merged: FailurePill[] = [];
  for (let end = pills.length; end > 0; end -= run) {
    const group = pills.slice(Math.max(0, end - run), end);
    merged.unshift({
      start: group[0].start,
      value: group.reduce((sum, pill) => sum + pill.value, 0),
    });
  }
  return merged;
}

function Comparison({
  metric,
  range,
  totals,
  previous,
  neverUsed,
}: {
  metric: Metric;
  range: UserUsageRange;
  totals: ApiKeyUsageTotals;
  previous: ApiKeyUsageTotals | undefined;
  neverUsed: boolean;
}): ReactNode {
  const { t, lang } = useT("user-panel");
  const now = totals[metric];
  const before = previous?.[metric] ?? 0;
  if (range !== "all" && previous && before > 0) {
    return (
      <Delta
        goodWhen={metric === "failed" ? "down" : "up"}
        lang={lang}
        template={t(`kpi.vs.${range}`)}
        value={(now - before) / before}
      />
    );
  }
  if (metric === "failed" && now === 0) return t("kpi.nothingFailed");
  if (totals.requests === 0 && (previous?.requests ?? 0) === 0 && neverUsed) {
    return t("kpi.noRequests");
  }
  if (range === "all") return t("kpi.lifetime");
  if (!previous) return null;
  return previous.requests === 0 ? t(`kpi.noneBefore.${range}`) : t(`kpi.zeroBefore.${range}`);
}

function Trend({
  data,
  color,
  idle,
}: {
  data: readonly { value: number }[];
  color?: string;
  idle: boolean;
}): JSX.Element {
  const { t } = useT("user-panel");
  return (
    <KpiSparkline
      color={color}
      data={data.length === 1 ? [data[0], data[0]] : data}
      emptyLabel={idle ? t("kpi.noTraffic") : undefined}
    />
  );
}

type LimitKind = "calls" | "credits" | "tokens";

const FOOTER_CLASS = "min-h-11 flex-col flex-nowrap items-stretch gap-2 py-4";

function FooterSkeleton(): JSX.Element {
  return (
    <CardFooter aria-hidden="true" className={FOOTER_CLASS}>
      <Skeleton className="h-1.5 w-full" />
      <Skeleton className="h-4 w-32" />
    </CardFooter>
  );
}

export function limitShare(share: number, reached: boolean, lang: Lang): string {
  const percent = (fraction: number, digits: number) =>
    numberFormat(lang, { style: "percent", maximumFractionDigits: digits }).format(fraction);
  if (reached) return percent(share, 0);
  if (share > 0 && share < 0.0005) return `<${percent(0.001, 1)}`;
  const digits = share < 0.1 ? 1 : 0;
  const step = 10 ** (digits + 2);
  return percent(Math.min(Math.round(share * step) / step, 0.99), digits);
}

function LimitFooter({ apiKey, kind }: { apiKey: UserKey | undefined; kind: LimitKind }) {
  const { t, lang } = useT("user-panel");
  const { t: ta } = useT("api");
  if (!apiKey) return <FooterSkeleton />;
  const [used, limit] =
    kind === "calls"
      ? [apiKey.successfulCalls, apiKey.callLimit]
      : kind === "credits"
        ? [apiKey.creditsUsed, apiKey.creditLimit]
        : [apiKey.tokensUsed, apiKey.tokenLimit];
  const full = (value: number) =>
    kind === "credits" ? formatCredits(value, 2, lang) : formatNumber(value, lang);
  const short = (value: number) =>
    kind === "credits" ? formatCredits(value, 2, lang) : formatCompact(value, lang);
  if (limit <= 0) {
    return (
      <CardFooter className={FOOTER_CLASS} data-limit="none">
        <Meter aria-hidden="true" max={1} min={0} value={0}>
          <MeterTrack className="h-1.5">
            <MeterIndicator />
          </MeterTrack>
        </Meter>
        <div className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 tabular-nums">
            {t("kpi.usedSinceCreated", { n: short(used) })}
          </span>
          <span className="inline-flex shrink-0 items-baseline gap-1.5">
            <HugeiconsIcon
              aria-hidden="true"
              className="size-3.5 self-center"
              icon={Infinity01Icon}
              strokeWidth={2}
            />
            {t("kpi.noLimit")}
          </span>
        </div>
      </CardFooter>
    );
  }
  const reached = used >= limit;
  const share = used / limit;
  const tone: MeterTone = limitTone(used, limit);
  const exact = used !== limit && short(used) === short(limit);
  const shown = (value: number) => (exact ? full(value) : short(value));
  return (
    <CardFooter className={FOOTER_CLASS} data-limit={tone}>
      <Meter
        aria-label={ta(`keys.${kind}Usage`, { used: full(used), limit: full(limit) })}
        max={limit}
        min={0}
        value={Math.min(used, limit)}
      >
        <MeterTrack className="h-1.5">
          <MeterIndicator tone={tone} />
        </MeterTrack>
      </Meter>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="tabular-nums">
          {t("kpi.ofLimit", { used: shown(used), limit: shown(limit) })}
        </span>
        <span
          className={cn(
            "font-medium tabular-nums",
            tone === "default" && "text-foreground",
            tone === "warning" && "text-warning-foreground",
            tone === "destructive" && "text-destructive-foreground",
          )}
        >
          {reached
            ? t("kpi.limitReached", { share: limitShare(share, true, lang) })
            : t("kpi.shareOfLimit", { share: limitShare(share, false, lang) })}
        </span>
      </div>
    </CardFooter>
  );
}

function OutcomeFooter({
  totals,
  loading,
}: {
  totals: ApiKeyUsageTotals | undefined;
  loading: boolean;
}): JSX.Element {
  const { t, lang } = useT("user-panel");
  if (loading) return <FooterSkeleton />;
  const parts: Part[] = totals
    ? [
        {
          key: "succeeded",
          label: t("kpi.succeeded", { n: formatNumber(totals.succeeded, lang) }),
          shown: formatNumber(totals.succeeded, lang),
          value: totals.succeeded,
          tone: "bg-success",
        },
        {
          key: "failed",
          label: t("kpi.failed"),
          shown: formatNumber(totals.failed, lang),
          value: totals.failed,
          tone: "bg-destructive",
        },
      ]
    : [];
  return (
    <CardFooter className={FOOTER_CLASS}>
      <SegmentBar className="mt-0" parts={parts} />
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="tabular-nums">
          {totals ? t("kpi.succeeded", { n: formatNumber(totals.succeeded, lang) }) : EMPTY}
        </span>
        {totals?.requests ? (
          <span className="font-medium text-foreground tabular-nums">
            {t("kpi.successRate", {
              rate: formatFraction(totals.succeeded / totals.requests, 1, lang),
            })}
          </span>
        ) : null}
      </div>
    </CardFooter>
  );
}

export function UsageKpis({
  apiKey,
  range,
  usage,
  entry,
  isError,
}: {
  apiKey: UserKey | undefined;
  range: UserUsageRange;
  usage: UserUsage | undefined;
  entry: ApiKeyUsageEntry | undefined;
  isError: boolean;
}): JSX.Element {
  const { t, lang } = useT("user-panel");
  const { t: tc } = useT();
  const totals = entry?.totals ?? usage?.totals;
  const loading = !usage && !isError;
  const series = entry?.series ?? [];
  const buckets = usage?.buckets ?? [];
  const period = t(`usage.period.${range}`);
  const idle = !totals?.requests;

  const card = (metric: Metric) => {
    if (!totals) {
      return {
        loading,
        value: EMPTY,
        sub: isError ? tc("state.notLoaded") : null,
        visual: null,
      };
    }
    return {
      loading,
      value: formatMetric(metric, totals[metric], lang),
      sub: (
        <Comparison
          metric={metric}
          neverUsed={!apiKey?.lastUsedAt}
          previous={usage?.previous}
          range={range}
          totals={totals}
        />
      ),
      visual:
        metric === "failed" ? (
          <FailurePills
            className="justify-between *:max-w-3"
            emptyLabel={idle ? t("kpi.noTraffic") : undefined}
            pills={mergePills(
              series.map((point, i) => ({ start: buckets[i], value: point.failed })),
            )}
          />
        ) : (
          <Trend
            color={TREND_COLOR[metric]}
            data={series.map((point) => ({ value: point[metric] }))}
            idle={idle}
          />
        ),
    };
  };

  return (
    <div aria-busy={loading ? true : undefined} className={KPI_GRID_CLASS} data-slot="usage-kpis">
      <KpiCard
        {...card("requests")}
        footer={<LimitFooter apiKey={apiKey} kind="calls" />}
        icon={Route01Icon}
        label={t("kpi.requests")}
        period={period}
      />
      <KpiCard
        {...card("failed")}
        footer={<OutcomeFooter loading={loading} totals={totals} />}
        icon={AlertCircleIcon}
        label={t("kpi.failed")}
        period={period}
        suffix={
          totals?.requests
            ? t("kpi.failureRate", { value: formatPercent(totals.failed, totals.requests, lang) })
            : null
        }
      />
      <KpiCard
        {...card("credits")}
        footer={<LimitFooter apiKey={apiKey} kind="credits" />}
        icon={CoinsDollarIcon}
        label={t("kpi.credits")}
        period={period}
      />
      <KpiCard
        {...card("tokens")}
        footer={<LimitFooter apiKey={apiKey} kind="tokens" />}
        icon={TokenCircleIcon}
        label={t("kpi.tokens")}
        period={period}
        suffix={
          totals?.tokens
            ? t("kpi.tokenSplit", {
                in: formatCompact(totals.inTokens, lang),
                out: formatCompact(totals.outTokens, lang),
              })
            : null
        }
      />
    </div>
  );
}
