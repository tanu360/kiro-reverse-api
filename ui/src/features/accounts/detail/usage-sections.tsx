import { useQuery } from "@tanstack/react-query";
import { type JSX, lazy, Suspense, useId, useMemo, useState } from "react";
import { Skeleton as SkulletSkeleton } from "skullet/react";
import { ChartSkeleton } from "@/components/shared/chart-skeleton";
import { CreditAmount } from "@/components/shared/credit-amount";
import { InfoHint } from "@/components/shared/info-hint";
import { useMinuteClock } from "@/components/shared/relative-time";
import { StatStrip, type StatStripItem } from "@/components/shared/stat-strip";
import { Card } from "@/components/ui/card";
import { accountCacheUsageQuery } from "@/lib/api/accounts";
import { heatmapQuery } from "@/lib/api/observe";
import type { Account, HeatmapCell } from "@/lib/api/types";
import {
  formatCompact,
  formatFraction,
  formatNumber,
  formatPercent,
  formatRelativeTime,
} from "@/lib/format";
import { type Lang, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { LiveActivityStrip } from "../account-activity";
import { UsageMeter } from "../account-cells";
import { ForecastLine } from "../account-forecast";
import { formatCreditAmount, formatResetDate, resetDateSec } from "../account-model";
import { BonusCredits } from "./bonus-credits";

const HOURS = 24;
const CHART_HEIGHT = 48;
// Drawn only as the loading skeleton, so its bars are as wide as real text.
const SAMPLE_REQUESTS = 128;
const SAMPLE_CACHE_USAGE = { inTokens: 8_000_000, cacheReadTokens: 4_000_000 };

const ActivityChart = lazy(() => import("./activity-chart"));

export function StatisticsSection({ account }: { account: Account }): JSX.Element {
  const { t, lang } = useT("accounts");
  const headingId = useId();
  const hasUsage = account.usageLimit > 0 || account.trialUsageLimit > 0;
  const resetSec = account.usageLimit > 0 ? resetDateSec(account.nextResetDate) : null;
  const stats: StatStripItem[] = [
    { label: t("detail.requests"), value: formatNumber(account.requestCount, lang) },
    { label: t("detail.errors"), value: formatNumber(account.errorCount, lang) },
    { label: t("detail.totalTokens"), value: formatCompact(account.totalTokens, lang) },
    {
      label: t("detail.totalCredits"),
      value: (
        <CreditAmount
          digits={1}
          format={(value) => formatCreditAmount(value, lang)}
          value={account.totalCredits}
        />
      ),
    },
  ];
  return (
    <Card
      aria-labelledby={headingId}
      className="@container min-w-0"
      data-slot="section-card"
      render={<section />}
    >
      <h2 className="sr-only" id={headingId}>
        {t("detail.statistics")}
      </h2>
      {hasUsage ? (
        <div className="p-4">
          <UsageMeter account={account} labelled />
          {resetSec !== null ? (
            <p className="mt-2 text-meta text-muted-foreground">
              {t("detail.resets", {
                date: formatResetDate(account.nextResetDate, lang),
                relative: formatRelativeTime(resetSec, lang),
              })}
            </p>
          ) : null}
          {account.usageLimit > 0 ? <ForecastLine accountId={account.id} className="mt-1" /> : null}
        </div>
      ) : null}
      <BonusCredits
        bonuses={account.bonuses}
        className={cn(hasUsage && "border-border-subtle border-t")}
      />
      <ActivityStrip
        accountId={account.id}
        className={cn((hasUsage || account.bonuses.length > 0) && "border-border-subtle border-t")}
      />
      <LiveActivityStrip accountId={account.id} className="border-border-subtle border-t" />
      <StatStrip className="border-border-subtle border-t" items={stats} />
      <CacheHitLine accountId={account.id} />
    </Card>
  );
}

function CacheHitLine({ accountId }: { accountId: string }): JSX.Element | null {
  const { t, lang } = useT("accounts");
  const query = useQuery(accountCacheUsageQuery());
  if (query.isError && !query.data) return null;
  const usage = query.isPending ? SAMPLE_CACHE_USAGE : query.data.accounts[accountId];
  return (
    <div className="flex items-baseline justify-between gap-3 border-border-subtle border-t px-4 py-3 text-meta text-muted-foreground">
      <InfoHint className="shrink-0" hint={t("detail.cacheHitHint")}>
        {t("detail.cacheHit")}
      </InfoHint>
      <div className="min-w-0 flex-1 text-end tabular-nums">
        <SkulletSkeleton label={t("detail.cacheHit")} loading={query.isPending}>
          <span>
            {usage ? (
              <>
                {t("detail.cacheHitTokens", {
                  read: formatCompact(usage.cacheReadTokens, lang),
                  input: formatCompact(usage.inTokens, lang),
                })}
                <span className="ms-2 font-semibold text-foreground">
                  {formatHitRate(usage.cacheReadTokens / usage.inTokens, lang)}
                </span>
              </>
            ) : (
              t("detail.cacheHitNone")
            )}
          </span>
        </SkulletSkeleton>
      </div>
    </div>
  );
}

function formatHitRate(rate: number, lang: Lang): string {
  if (rate > 0 && rate < 0.0005) return `<${formatFraction(0.001, 1, lang)}`;
  if (rate < 1 && rate >= 0.9995) return `>${formatFraction(0.999, 1, lang)}`;
  return formatFraction(rate, 1, lang);
}

function ActivityStrip({
  accountId,
  className,
}: {
  accountId: string;
  className?: string;
}): JSX.Element | null {
  const { t, lang } = useT("accounts");
  const now = useMinuteClock() / 1000;
  const query = useQuery(heatmapQuery(HOURS * 60, { bucketMin: 60, live: false }));
  const [hovered, setHovered] = useState<number | null>(null);
  const row = query.data?.accounts.find((item) => item.accountId === accountId);
  const cells = useMemo(
    (): HeatmapCell[] =>
      row
        ? row.cells.slice(0, HOURS).reverse()
        : Array.from({ length: HOURS }, (_, index) => ({
            offset: HOURS - 1 - index,
            reqs: 0,
            failures: 0,
          })),
    [row],
  );
  if (query.isError) return null;

  const total = query.isPending ? SAMPLE_REQUESTS : cells.reduce((sum, cell) => sum + cell.reqs, 0);
  const failures = cells.reduce((sum, cell) => sum + cell.failures, 0);
  const point = hovered === null ? undefined : cells[hovered];

  let summary: string;
  if (point) {
    const when = formatRelativeTime(now - point.offset * 3600, lang);
    const requests = formatNumber(point.reqs, lang);
    summary =
      point.failures > 0
        ? t("detail.activityPointFailed", {
            count: point.reqs,
            when,
            requests,
            failures: formatNumber(point.failures, lang),
          })
        : t("detail.activityPoint", { count: point.reqs, when, requests });
  } else {
    summary =
      total > 0
        ? t("detail.activitySummary", {
            count: total,
            requests: formatNumber(total, lang),
            rate: formatPercent(total - failures, total, lang),
          })
        : t("detail.activityNone");
  }

  const placeholder = <ChartSkeleton style={{ height: CHART_HEIGHT }} />;
  return (
    <div className={cn("px-4 py-3.5", className)}>
      <div className="flex items-baseline justify-between gap-3 text-meta text-muted-foreground">
        <span>{t("detail.activity")}</span>
        <div className="min-w-0 flex-1 truncate text-end tabular-nums">
          <SkulletSkeleton label={t("detail.activity")} loading={query.isPending}>
            <span>{summary}</span>
          </SkulletSkeleton>
        </div>
      </div>
      <div className="mt-2">
        {query.isPending ? (
          placeholder
        ) : (
          <Suspense fallback={placeholder}>
            <ActivityChart
              data={cells}
              height={CHART_HEIGHT}
              idle={total === 0}
              onHover={setHovered}
            />
          </Suspense>
        )}
      </div>
      <div
        aria-hidden="true"
        className="mt-1.5 flex justify-between text-meta text-muted-foreground"
      >
        <span>{t("detail.activityStart")}</span>
        <span>{t("detail.activityEnd")}</span>
      </div>
    </div>
  );
}
