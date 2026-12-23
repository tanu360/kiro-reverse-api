import { ChartLineData02Icon, KeyRoundIcon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { type JSX, lazy, type ReactNode, Suspense, useMemo, useState } from "react";
import { Skeleton as SkulletSkeleton } from "skullet/react";
import { ChartLegendHoverProvider } from "@/components/charts/chart-legend-hover";
import {
  Legend,
  LegendItem,
  type LegendItemData,
  LegendLabel,
  LegendMarker,
  LegendValue,
} from "@/components/charts/legend";
import { useSeriesToggle } from "@/components/charts/use-series-toggle";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorState } from "@/components/shared/error-state";
import { KeyValueGrid } from "@/components/shared/key-value-grid";
import { RelativeTime } from "@/components/shared/relative-time";
import {
  ResponsiveSheet,
  ResponsiveSheetDescription,
  ResponsiveSheetHeader,
  ResponsiveSheetPanel,
  ResponsiveSheetTitle,
} from "@/components/shared/responsive-sheet";
import { SectionCard } from "@/components/shared/section-card";
import { SegmentedPicker } from "@/components/shared/segmented-picker";
import { StatStrip } from "@/components/shared/stat-strip";
import { UnlimitedMark } from "@/components/shared/unlimited-mark";
import { Card } from "@/components/ui/card";
import { RadioGroupPrimitive, RadioPrimitive } from "@/components/ui/radio-group";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { FAILED_COLOR, MODEL_COLORS, SUCCEEDED_COLOR } from "@/features/overview/colors";
import { TrafficChartSkeleton } from "@/features/overview/traffic-card";
import type { StackedBar, TrafficSeries } from "@/features/overview/traffic-chart";
import { usePrefersReducedMotion } from "@/hooks/use-prefers-reduced-motion";
import {
  API_KEY_USAGE_RANGES,
  type ApiKeyUsageEntry,
  type ApiKeyUsageRange,
  type ApiKeyUsageResponse,
  type ApiKeyUsageTotals,
  apiKeyUsageBreakdownQuery,
  apiKeyUsageQuery,
} from "@/lib/api/api-key-usage";
import { apiKeysQuery } from "@/lib/api/api-keys";
import type { ApiKey } from "@/lib/api/types";
import {
  EMPTY,
  formatCompact,
  formatCredits,
  formatDateTime,
  formatFraction,
  formatItems,
  formatNumber,
} from "@/lib/format";
import { type TFunction, useT } from "@/lib/i18n";
import { useMaskText } from "@/lib/privacy";
import { cn } from "@/lib/utils";
import { KeyStatus } from "./api-keys-card";
import { UsageBreakdownCard } from "./key-usage-breakdown";
import { type UsageIdentity, useUsageLabel } from "./key-usage-label";
import { KeyLimitsCard } from "./key-usage-limits";
import {
  EMPTY_TOTALS,
  findEntry,
  SHEET_METRICS,
  seriesBars,
  type UsageMetric,
} from "./key-usage-model";
import { SheetMark } from "./sheet-mark";

const TrafficChart = lazy(() => import("@/features/overview/traffic-chart"));

function isRange(value: unknown): value is ApiKeyUsageRange {
  return typeof value === "string" && (API_KEY_USAGE_RANGES as readonly string[]).includes(value);
}

interface MetricSeries {
  primary: TrafficSeries;
  secondary?: TrafficSeries;
  values: (totals: ApiKeyUsageTotals) => [number, number?];
}

function metricSeries(metric: UsageMetric, t: TFunction): MetricSeries {
  if (metric === "tokens") {
    return {
      primary: { label: t("usage.inputTokens"), color: MODEL_COLORS[0] },
      secondary: { label: t("usage.outputTokens"), color: MODEL_COLORS[2] },
      values: (totals) => [totals.inTokens, totals.outTokens],
    };
  }
  if (metric === "credits") {
    return {
      primary: { label: t("usage.metric.credits"), color: SUCCEEDED_COLOR },
      values: (totals) => [totals.credits],
    };
  }
  return {
    primary: { label: t("usage.succeeded"), color: SUCCEEDED_COLOR },
    secondary: { label: t("usage.failed"), color: FAILED_COLOR },
    values: (totals) => [totals.succeeded, totals.failed],
  };
}

interface ApiKeyUsageSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entryRef: string;
  identity: UsageIdentity;
  initialRange?: ApiKeyUsageRange;
}

export function UsageRangeControl({
  value,
  onValueChange,
  className,
}: {
  value: ApiKeyUsageRange;
  onValueChange: (range: ApiKeyUsageRange) => void;
  className?: string;
}): JSX.Element {
  const { t } = useT("api");
  return (
    <SegmentedControl
      className={className}
      render={
        <RadioGroupPrimitive
          aria-label={t("usage.range")}
          onValueChange={(next) => {
            if (isRange(next)) onValueChange(next);
          }}
          value={value}
        />
      }
      size="sm"
    >
      {API_KEY_USAGE_RANGES.map((range) => (
        <SegmentedControlItem key={range} render={<RadioPrimitive.Root value={range} />}>
          {t(`usage.range.${range}`)}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  );
}

function UsageTotalsStrip({
  totals,
  loading,
}: {
  totals: ApiKeyUsageTotals | undefined;
  loading: boolean;
}): JSX.Element {
  const { t, lang } = useT("api");
  const data = !loading;
  const stat = (content: ReactNode) => (
    <SkulletSkeleton label={t("common:state.loading")} loading={loading}>
      {content}
    </SkulletSkeleton>
  );
  return (
    <StatStrip
      items={[
        {
          label: t("usage.metric.requests"),
          value: stat(formatNumber(data ? (totals?.requests ?? 0) : 1234, lang)),
        },
        {
          label: t("usage.failed"),
          value:
            !data || (totals && totals.requests > 0) ? (
              stat(
                <span className="inline-flex items-baseline gap-1.5">
                  {formatNumber(data ? (totals?.failed ?? 0) : 12, lang)}
                  <span className="font-normal text-meta text-muted-foreground">
                    {formatFraction(
                      data && totals ? totals.failed / totals.requests : 0.01,
                      1,
                      lang,
                    )}
                  </span>
                </span>,
              )
            ) : (
              <span className="text-muted-foreground">{EMPTY}</span>
            ),
        },
        {
          label: t("usage.metric.credits"),
          value: stat(formatCredits(data ? (totals?.credits ?? 0) : 123.45, 2, lang)),
        },
        {
          label: t("usage.metric.tokens"),
          value: stat(formatCompact(data ? (totals?.tokens ?? 0) : 1_200_000, lang)),
        },
      ]}
    />
  );
}

interface UsageChartCardProps {
  data: ApiKeyUsageResponse | undefined;
  entry: ApiKeyUsageEntry | undefined;
  range: ApiKeyUsageRange;
  isError: boolean;
  error: unknown;
  retrying: boolean;
  onRetry: () => void;
  className?: string;
}

export function UsageChartCard({
  data,
  entry,
  range,
  isError,
  error,
  retrying,
  onRetry,
  className,
}: UsageChartCardProps): JSX.Element {
  const { t, lang } = useT("api");
  const reducedMotion = usePrefersReducedMotion();
  const [metric, setMetric] = useState<UsageMetric>("requests");
  const series = metricSeries(metric, t);
  const totals = entry?.totals;
  const earlier = entry?.earlier?.requests ?? 0;
  const bucket = data?.bucket ?? (range === "24h" ? "hour" : "day");
  const bucketSeconds = data?.bucketSeconds ?? (range === "24h" ? 3600 : 86400);
  const tzOffset = data?.tzOffset ?? 0;
  const period = useMemo(
    () => ({ bucket, bucketSeconds, tzOffset }),
    [bucket, bucketSeconds, tzOffset],
  );
  const labels = series.secondary
    ? [series.primary.label, series.secondary.label]
    : [series.primary.label];
  const { isHidden, toggle } = useSeriesToggle(labels);
  const stack = (series.secondary ? [series.primary, series.secondary] : [series.primary]).map(
    (part) => ({ ...part, hidden: isHidden(part.label) }),
  );
  const bars = useMemo(
    (): StackedBar[] =>
      data
        ? seriesBars(data, entry, metric).map((bar) => ({
            date: new Date(bar.start * 1000),
            parts: [bar.primary, bar.secondary],
          }))
        : [],
    [data, entry, metric],
  );
  const empty = !bars.some((bar) => bar.parts.some((value) => (value ?? 0) > 0));
  const nothingShown = !bars.some((bar) =>
    bar.parts.some((value, index) => !stack[index]?.hidden && (value ?? 0) > 0),
  );
  const formatValue = (value: number) =>
    metric === "credits" ? formatCredits(value, 2, lang) : formatNumber(value, lang);

  const values = data ? series.values(totals ?? EMPTY_TOTALS) : [];
  const legendItems: LegendItemData[] = stack.map((part, index) => ({
    ...part,
    value: values[index],
  }));
  const legend = (
    <Legend aria-label={t("usage.legend")} items={legendItems} onToggle={toggle}>
      <LegendItem>
        <LegendMarker />
        <LegendLabel />
        <LegendValue formatValue={formatValue} />
      </LegendItem>
    </Legend>
  );
  const placeholder = <TrafficChartSkeleton />;

  const loading = !data;
  const showEmpty = !loading && empty;
  const errorState = (
    <ErrorState
      compact
      error={error}
      onRetry={onRetry}
      retrying={retrying}
      title={t("usage.loadFailed")}
    />
  );
  let body: JSX.Element;
  if (!data && isError) {
    body = errorState;
  } else {
    body = (
      <div className="relative flex flex-col gap-3">
        {data && isError ? errorState : null}
        {legend}
        <div>
          <div aria-hidden="true" className={cn(showEmpty && "opacity-40")}>
            {loading ? (
              placeholder
            ) : (
              <Suspense fallback={placeholder}>
                <TrafficChart
                  bars={bars}
                  bucketMin={bucketSeconds / 60}
                  empty={nothingShown}
                  formatValue={formatValue}
                  lang={lang}
                  period={period}
                  reducedMotion={reducedMotion}
                  series={stack}
                  wholeNumbers={metric !== "credits"}
                />
              </Suspense>
            )}
          </div>
          {showEmpty ? (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <EmptyState
                description={t("usage.emptyBody")}
                icon={ChartLineData02Icon}
                title={t("usage.emptyTitle")}
                variant="compact"
              />
            </div>
          ) : null}
        </div>
        {earlier > 0 ? (
          <p className="text-muted-foreground text-xs">
            {t("usage.earlierNote", { count: earlier, n: formatNumber(earlier, lang) })}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <ChartLegendHoverProvider>
      <SectionCard
        actions={
          <SegmentedPicker
            items={SHEET_METRICS.map((value) => ({ value, label: t(`usage.metric.${value}`) }))}
            label={t("usage.metric")}
            onValueChange={setMetric}
            value={metric}
          />
        }
        className={className}
        description={range === "all" ? t(`usage.per.all.${bucket}`) : t(`usage.per.${range}`)}
        descriptionVariant="inline"
        icon={ChartLineData02Icon}
        title={t(`usage.metric.${metric}`)}
      >
        {body}
      </SectionCard>
    </ChartLegendHoverProvider>
  );
}

export function ApiKeyUsageSheet({
  open,
  onOpenChange,
  entryRef: ref,
  identity,
  initialRange = "24h",
}: ApiKeyUsageSheetProps): JSX.Element {
  const { t, lang } = useT("api");
  const label = useUsageLabel();
  const mask = useMaskText();
  const [range, setRange] = useState<ApiKeyUsageRange>(initialRange);
  const query = useQuery({ ...apiKeyUsageQuery(range), enabled: open });
  const breakdown = useQuery({ ...apiKeyUsageBreakdownQuery(ref, range), enabled: open });
  const keys = useQuery({ ...apiKeysQuery(), enabled: open });
  const data = query.data;
  const entry = findEntry(data, ref);
  const apiKey = ref.startsWith("key:")
    ? keys.data?.find((candidate) => `key:${candidate.id}` === ref)
    : undefined;
  const shown = label(entry ?? identity);
  const allowedAccounts = (key: ApiKey): string => {
    const bound = key.accountIds?.length ?? 0;
    const tags = key.accountTags ?? [];
    const parts: string[] = [];
    if (bound > 0) {
      parts.push(t("keys.boundAccounts", { count: bound, n: formatNumber(bound, lang) }));
    }
    if (tags.length > 0) {
      parts.push(
        t("common:text.labelValue", {
          label: t("form.accountTags"),
          value: formatItems(
            tags.map((tag) => mask(tag)),
            lang,
          ),
        }),
      );
    }
    const [first, second] = parts;
    if (!first) return t("usage.everyAccount");
    return second ? t("common:text.joinList", { first, second }) : first;
  };

  return (
    <ResponsiveSheet onOpenChange={onOpenChange} open={open}>
      <ResponsiveSheetHeader>
        <div className="flex items-start gap-3">
          <SheetMark icon={shown.icon} />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <ResponsiveSheetTitle className="truncate">{shown.title}</ResponsiveSheetTitle>
            <ResponsiveSheetDescription
              className={cn("min-w-0 truncate", shown.keyMasked && "font-mono")}
            >
              {shown.keyMasked || shown.hint}
            </ResponsiveSheetDescription>
          </div>
        </div>
      </ResponsiveSheetHeader>
      <ResponsiveSheetPanel className="flex flex-col gap-4">
        <UsageRangeControl className="self-end" onValueChange={setRange} value={range} />
        <Card className="@container min-w-0">
          <UsageTotalsStrip loading={!data} totals={entry?.totals} />
        </Card>
        <UsageChartCard
          data={data}
          entry={entry}
          error={query.error}
          isError={query.isError}
          onRetry={() => void query.refetch()}
          range={range}
          retrying={query.isFetching}
        />
        <UsageBreakdownCard
          accounts={breakdown.data?.accounts}
          error={breakdown.error}
          loading={breakdown.isPending}
          models={breakdown.data?.models}
          onRetry={() => void breakdown.refetch()}
          retrying={breakdown.isFetching}
        />
        {apiKey ? (
          <SectionCard icon={KeyRoundIcon} slim title={t("usage.keyDetails")}>
            <div className="p-4">
              <KeyValueGrid
                items={[
                  { label: t("keys.status"), value: <KeyStatus apiKey={apiKey} />, span: 2 },
                  {
                    label: t("form.allowedModels"),
                    value: apiKey.allowedModels?.length
                      ? formatItems(apiKey.allowedModels, lang)
                      : t("form.modelsAll"),
                    span: apiKey.allowedModels?.length ? 2 : 1,
                  },
                  { label: t("usage.allowedAccounts"), value: allowedAccounts(apiKey) },
                  {
                    label: t("form.rpmLimit"),
                    value: apiKey.rpmLimit ? (
                      t("keys.rpmLimit", { n: formatNumber(apiKey.rpmLimit, lang) })
                    ) : (
                      <UnlimitedMark />
                    ),
                  },
                  {
                    label: t("form.expiresAt"),
                    value: apiKey.expiresAt
                      ? apiKey.expired
                        ? t("usage.expiredAt", { time: formatDateTime(apiKey.expiresAt, lang) })
                        : formatDateTime(apiKey.expiresAt, lang)
                      : t("usage.never"),
                  },
                  {
                    label: t("keys.lastUsed"),
                    value: apiKey.lastUsedAt ? (
                      <RelativeTime value={apiKey.lastUsedAt} />
                    ) : (
                      t("keys.neverUsed")
                    ),
                  },
                  { label: t("usage.created"), value: formatDateTime(apiKey.createdAt, lang) },
                ]}
              />
            </div>
          </SectionCard>
        ) : null}
        {apiKey ? <KeyLimitsCard apiKey={apiKey} /> : null}
      </ResponsiveSheetPanel>
    </ResponsiveSheet>
  );
}
