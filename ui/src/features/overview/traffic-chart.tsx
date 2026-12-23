import { curveMonotoneX, line } from "d3-shape";
import { type JSX, useId, useMemo } from "react";
import { dateLabelCount, rightAxisMargin } from "@/components/charts/axis-fit";
import { Bar } from "@/components/charts/bar";
import { BarChart } from "@/components/charts/bar-chart";
import { BarXAxis } from "@/components/charts/bar-x-axis";
import { useChartStable, useSettledYScale } from "@/components/charts/chart-context";
import { ChartTooltip, TooltipContent, type TooltipRow } from "@/components/charts/tooltip";
import { YAxis } from "@/components/charts/y-axis";
import { useIsMobile } from "@/hooks/use-media-query";
import { formatNumber, formatTime } from "@/lib/format";
import type { Lang } from "@/lib/i18n";
import { bucketLabel, bucketTitle, type TimeBucket } from "@/lib/time-buckets";
import type { TrafficPoint } from "./aggregate";
import { PREVIOUS_COLOR, TRACK_COLOR } from "./colors";
import { PLOT_HEIGHT } from "./traffic-card";

const MARGIN = { top: 8, right: 36, bottom: 28, left: 8 };
const TIME_LABELS = { base: 3, sm: 4, md: 6 };

export interface TrafficSeries {
  label: string;
  color: string;
  hidden?: boolean;
}

export interface TrafficBar extends TrafficPoint {
  retried: number;
}

export interface StackedBar {
  date: Date;
  parts: readonly number[];
  previous?: number;
}

export interface TrafficPeriod {
  bucket: TimeBucket;
  bucketSeconds: number;
  tzOffset: number;
}

// Name must contain "Pattern" after minifying: BarChart then lays it out before the bars.
function HatchPattern({ id, color }: { id: string; color: string }): JSX.Element {
  return (
    <pattern
      height={6}
      id={id}
      patternTransform="rotate(45)"
      patternUnits="userSpaceOnUse"
      width={6}
    >
      <rect fill={color} fillOpacity={0.3} height={6} width={6} />
      <rect fill={color} height={6} width={3} />
    </pattern>
  );
}
HatchPattern.displayName = "HatchPattern";

function WholeNumberYAxis(): JSX.Element {
  const scale = useSettledYScale();
  const ticks = scale.ticks(4).filter((tick) => Number.isInteger(tick));
  return <YAxis numTicks={4} side="right" tickValues={ticks} />;
}
// Named YAxis so BarChart keeps it out of the series' reveal clip.
WholeNumberYAxis.displayName = "YAxis";

// BarChart draws a component named "BarColumnTrack" under the series.
function BarColumnTrack(): JSX.Element | null {
  const { data, barScale, bandWidth, barXAccessor, innerHeight } = useChartStable();
  if (!barScale || !barXAccessor || !bandWidth) return null;
  const radius = Math.min(3, bandWidth / 2);
  return (
    <g>
      {data.map((datum) => {
        const key = barXAccessor(datum);
        return (
          <rect
            fill={TRACK_COLOR}
            fillOpacity={0.55}
            height={innerHeight}
            key={key}
            rx={radius}
            width={bandWidth}
            x={barScale(key) ?? 0}
            y={0}
          />
        );
      })}
    </g>
  );
}
BarColumnTrack.displayName = "BarColumnTrack";

// BarChart draws a component named "TrendLine" above every bar.
function TrendLine({ dataKey }: { dataKey: string }): JSX.Element | null {
  const { data, barScale, bandWidth, barXAccessor, yScale } = useChartStable();
  const path = useMemo(() => {
    if (!barScale || !barXAccessor || !bandWidth) return null;
    const centre = (datum: Record<string, unknown>) =>
      (barScale(barXAccessor(datum)) ?? 0) + bandWidth / 2;
    return line<Record<string, unknown>>()
      .curve(curveMonotoneX)
      .x(centre)
      .y((datum) => yScale(Number(datum[dataKey] ?? 0)))(data);
  }, [data, barScale, bandWidth, barXAccessor, yScale, dataKey]);
  if (!path) return null;
  return (
    <path
      d={path}
      fill="none"
      stroke={PREVIOUS_COLOR}
      strokeDasharray="4 4"
      strokeLinecap="round"
      strokeWidth={1.5}
    />
  );
}
TrendLine.displayName = "TrendLine";

const partKey = (index: number) => `part${String(index)}`;

export default function TrafficChart({
  bars,
  series,
  bucketMin,
  period,
  lang,
  previousLabel = "",
  bucketSize,
  formatValue,
  wholeNumbers = false,
  reducedMotion,
  empty = false,
}: {
  bars: StackedBar[];
  series: readonly TrafficSeries[];
  bucketMin: number;
  period?: TrafficPeriod;
  lang: Lang;
  previousLabel?: string;
  bucketSize?: string;
  formatValue?: (value: number) => string;
  wholeNumbers?: boolean;
  reducedMotion: boolean;
  empty?: boolean;
}): JSX.Element {
  const phone = useIsMobile();
  const id = useId().replace(/:/g, "");
  const hasPrevious = bars.some((bar) => bar.previous !== undefined);
  const format = formatValue ?? ((value: number) => formatNumber(value, lang));
  const shown = series.map((part) => (part.hidden ? "0" : "1")).join("");
  const data = useMemo(
    () =>
      bars.map((bar) => {
        const start = bar.date.getTime() / 1000;
        const row: { name: string } & Record<string, string | number> = {
          name: period
            ? bucketLabel(start, period.bucket, period.tzOffset, lang)
            : formatTime(start, lang),
          start,
        };
        let stacked = 0;
        for (let index = 0; index < shown.length; index++) {
          const value = shown[index] === "1" ? (bar.parts[index] ?? 0) : 0;
          row[partKey(index)] = value;
          stacked += value;
        }
        if (bar.previous !== undefined) {
          row.previous = bar.previous;
          // Invisible cap above the stack, so the y-scale reaches the dashed line too.
          row.headroom = Math.max(0, bar.previous - stacked);
        }
        return row;
      }),
    [bars, shown, lang, period],
  );
  const margin = useMemo(
    () =>
      period
        ? {
            ...MARGIN,
            right: rightAxisMargin(
              Math.max(
                0,
                ...bars.map((bar) =>
                  bar.parts.reduce(
                    (sum, value, index) => (shown[index] === "1" ? sum + value : sum),
                    0,
                  ),
                ),
              ),
              MARGIN.right,
              lang,
            ),
          }
        : MARGIN,
    [bars, shown, period, lang],
  );
  const maxLabels = useMemo(
    () => (period ? dateLabelCount(data.map((datum) => datum.name)) : TIME_LABELS),
    [data, period],
  );

  return (
    <BarChart
      animationDuration={reducedMotion ? 0 : undefined}
      // BarChart keeps its first series: new colours need a remount or the old hatching stays.
      key={series.map((part) => part.color).join(" ")}
      aspectRatio="auto"
      barGap={phone ? 0.22 : 0.35}
      className={PLOT_HEIGHT}
      data={data}
      margin={margin}
      stacked
      stackGap={1}
      xDataKey="name"
    >
      {series.map((part, index) => (
        // Key must differ from the sibling Bars' partKey, or React warns.
        <HatchPattern
          color={part.color}
          id={`${partKey(index)}-${id}`}
          key={`hatch-${partKey(index)}`}
        />
      ))}
      {empty ? null : <BarColumnTrack />}
      {empty ? null : wholeNumbers ? <WholeNumberYAxis /> : <YAxis numTicks={4} side="right" />}
      {series.map((part, index) => (
        <Bar
          animate={!reducedMotion}
          dataKey={partKey(index)}
          fill={`url(#${partKey(index)}-${id})`}
          key={partKey(index)}
          lineCap={2}
          stroke={part.color}
        />
      ))}
      {hasPrevious ? <Bar animate={false} dataKey="headroom" fill="transparent" /> : null}
      {hasPrevious && !empty ? <TrendLine dataKey="previous" /> : null}
      <BarXAxis maxLabels={maxLabels} tickerHalfWidth={0} />
      {empty ? null : (
        <ChartTooltip
          content={({ point }) => {
            const start = Number(point.start);
            const rows: TooltipRow[] = [];
            for (const [index, part] of series.entries()) {
              if (part.hidden) continue;
              rows.push({
                color: part.color,
                label: part.label,
                value: format(Number(point[partKey(index)] ?? 0)),
              });
            }
            if (hasPrevious) {
              rows.push({
                color: PREVIOUS_COLOR,
                label: previousLabel,
                value: format(Number(point.previous ?? 0)),
              });
            }
            return (
              <TooltipContent
                meta={period ? undefined : bucketSize}
                mono
                rows={rows}
                title={
                  period
                    ? bucketTitle(start, period.bucket, period.bucketSeconds, period.tzOffset, lang)
                    : `${formatTime(start, lang)}–${formatTime(start + bucketMin * 60, lang)}`
                }
              />
            );
          }}
          showCrosshair={false}
          showDatePill={false}
          showDots={false}
        />
      )}
    </BarChart>
  );
}
