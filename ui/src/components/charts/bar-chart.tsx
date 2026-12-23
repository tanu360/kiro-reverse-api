"use client";

import { type ScaleTime, scaleBand, scaleLinear } from "d3-scale";
import type { Transition } from "motion/react";
import { domAnimation, LazyMotion } from "motion/react";
import {
  memo,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { cn } from "@/lib/utils";
import { DEFAULT_ANIMATION_EASING } from "./animation";
import { bandKeys } from "./band-keys";
import type { BarProps } from "./bar";
import { topSquareCenterY } from "./bar-squares-layout";
import {
  forEachChartChild,
  isClipExcludedComponent,
  isPostOverlayComponent,
  isUnderlayComponent,
  renderKeyedChartLayers,
  resolveChartChildElement,
} from "./chart-child-passthrough";
import { ChartProvider, type LineConfig, type Margin, type TooltipData } from "./chart-context";
import { isGradientDefComponent, isPatternDefComponent } from "./chart-defs";
import { shortDateFmt } from "./chart-formatters";
import { ParentSize } from "./chart-parent-size";
import {
  type ChartPhase,
  type ChartStatus,
  DEFAULT_CHART_LIFECYCLE,
  resolveRestingChartPhase,
} from "./chart-phase";
import { BarLoadingSkeleton } from "./loading-sweep";
import { localPoint } from "./local-point";
import { extractReferenceAreaConfigs } from "./reference-area-config";
import { useScheduledTooltip } from "./use-scheduled-tooltip";
import {
  buildYScalesForLines,
  getPrimaryYScale,
  normalizeYAxisId,
  wrapSingleYScale,
} from "./y-axis-scales";
import { collectBarValueExtents, resolveBarValueDomain } from "./y-domain-utils";

const FALLBACK_LOADING_BARS = 12;

type BarOrientation = "vertical" | "horizontal";

interface BarChartProps {
  data: Record<string, unknown>[];
  xDataKey?: string;
  margin?: Partial<Margin>;
  animationDuration?: number;
  animationEasing?: string;
  enterTransition?: Transition;
  revealSignature?: string;
  aspectRatio?: string;
  className?: string;
  barGap?: number;
  barWidth?: number;
  orientation?: BarOrientation;
  stacked?: boolean;
  stackGap?: number;
  squareSnap?: { squareGap: number; groupGap?: number; fit?: boolean };
  children?: ReactNode;
  onPhaseChange?: (phase: ChartPhase) => void;
  status?: ChartStatus;
  loadingFill?: string;
}

const DEFAULT_MARGIN: Margin = { top: 40, right: 40, bottom: 40, left: 40 };

function isSeriesOverlayComponent(child: ReactElement): boolean {
  const childType = child.type as { displayName?: string; name?: string };
  const componentName =
    typeof child.type === "function" ? childType.displayName || childType.name || "" : "";
  return componentName === "TrendLine";
}

function extractBarConfigs(children: ReactNode): LineConfig[] {
  const configs: LineConfig[] = [];

  forEachChartChild(children, (child) => {
    const childType = child.type as {
      displayName?: string;
      name?: string;
      __isBarDepthLayer?: boolean;
    };
    // Bar-depth layers carry a dataKey but are not series: counting them shrinks the bars.
    if (childType.__isBarDepthLayer) {
      return;
    }
    const componentName =
      typeof child.type === "function" ? childType.displayName || childType.name || "" : "";
    if (componentName === "TrendLine") {
      return;
    }

    const props = child.props as BarProps | undefined;
    const isBarComponent =
      componentName === "Bar" ||
      componentName === "BarSquares" ||
      (props && typeof props.dataKey === "string" && props.dataKey.length > 0);

    if (isBarComponent && props?.dataKey) {
      const dotColor = props.stroke || props.fill || "var(--chart-line-primary)";
      configs.push({
        dataKey: props.dataKey,
        stroke: dotColor,
        strokeWidth: 0,
        yAxisId: props.yAxisId,
      });
    }
  });

  return configs;
}

interface ChartInnerProps {
  width: number;
  height: number;
  data: Record<string, unknown>[];
  xDataKey: string;
  margin: Margin;
  animationDuration: number;
  animationEasing: string;
  enterTransition?: Transition;
  revealSignature?: string;
  barGap: number;
  barWidthProp?: number;
  orientation: BarOrientation;
  stacked: boolean;
  stackGap: number;
  squareSnap?: { squareGap: number; groupGap?: number; fit?: boolean };
  children: ReactNode;
  containerRef: React.RefObject<HTMLDivElement | null>;
  onPhaseChange?: (phase: ChartPhase) => void;
  status: ChartStatus;
  loadingFill?: string;
}

function ChartInner(props: ChartInnerProps) {
  const { width, height } = props;
  if (width < 10 || height < 10) {
    return null;
  }
  return <ChartCore {...props} />;
}

const ChartCore = memo(function ChartCore({
  width,
  height,
  data,
  xDataKey,
  margin,
  animationDuration,
  animationEasing,
  enterTransition,
  revealSignature = "",
  barGap,
  barWidthProp,
  orientation,
  stacked,
  stackGap,
  squareSnap,
  children,
  containerRef,
  onPhaseChange,
  status,
  loadingFill,
}: ChartInnerProps) {
  const { tooltipData, setTooltipData, scheduleTooltip, clearTooltip, resetTooltipDedupe } =
    useScheduledTooltip<TooltipData>();
  const [isLoaded, setIsLoaded] = useState(() => animationDuration <= 0 && status !== "loading");
  const [revealEpoch, setRevealEpoch] = useState(1);
  const hoveredBarIndex = tooltipData?.index ?? null;

  const isHorizontal = orientation === "horizontal";

  const lines = useMemo(() => extractBarConfigs(children), [children]);
  const effectiveLoadingFill = loadingFill ?? lines[0]?.stroke ?? "var(--foreground)";

  const innerWidth = width - margin.left - margin.right;
  const innerHeight = height - margin.top - margin.bottom;

  const categoryAccessor = useCallback(
    (d: Record<string, unknown>): string => {
      const value = d[xDataKey];
      if (value instanceof Date) {
        return shortDateFmt.format(value);
      }
      return String(value ?? "");
    },
    [xDataKey],
  );

  const xAccessorDate = useCallback(
    (d: Record<string, unknown>): Date => {
      const value = d[xDataKey];
      if (value instanceof Date) {
        return value;
      }
      return new Date();
    },
    [xDataKey],
  );

  const dateLabels = useMemo(() => data.map((d) => categoryAccessor(d)), [data, categoryAccessor]);

  const categoryKeys = useMemo(() => {
    const keys = bandKeys(dateLabels);
    return new Map(data.map((d, index) => [d, keys[index]]));
  }, [data, dateLabels]);
  const categoryKey = useCallback(
    (d: Record<string, unknown>): string => categoryKeys.get(d) ?? categoryAccessor(d),
    [categoryKeys, categoryAccessor],
  );

  const categoryScale = useMemo(() => {
    const domain = data.map((d) => categoryKey(d));
    const range: [number, number] = isHorizontal ? [0, innerHeight] : [0, innerWidth];
    return scaleBand().domain(domain).range(range).padding(barGap);
  }, [innerWidth, innerHeight, data, categoryKey, barGap, isHorizontal]);

  const bandWidth = barWidthProp ?? categoryScale.bandwidth();

  const valueExtents = useMemo(
    () =>
      collectBarValueExtents(
        data,
        lines.map((line) => line.dataKey),
        stacked,
      ),
    [data, lines, stacked],
  );

  const valueScale = useMemo(() => {
    const range = isHorizontal ? [0, innerWidth] : [innerHeight, 0];
    return scaleLinear().domain(resolveBarValueDomain(valueExtents)).nice().range(range);
  }, [innerWidth, innerHeight, valueExtents, isHorizontal]);

  const yScales = useMemo(() => {
    if (isHorizontal) {
      return wrapSingleYScale(valueScale);
    }
    return buildYScalesForLines({
      lines,
      data,
      innerHeight,
      resolveDomain: (dataKeys) =>
        resolveBarValueDomain(collectBarValueExtents(data, dataKeys, stacked)),
    });
  }, [data, innerHeight, isHorizontal, lines, stacked, valueScale]);

  const primaryYScale = getPrimaryYScale(yScales, valueScale);

  const stackOffsets = useMemo(() => {
    if (!stacked) {
      return undefined;
    }
    const offsets = new Map<number, Map<string, number>>();
    for (let i = 0; i < data.length; i++) {
      const d = data[i];
      if (!d) {
        continue;
      }
      const pointOffsets = new Map<string, number>();
      let cumulative = 0;
      for (const line of lines) {
        pointOffsets.set(line.dataKey, cumulative);
        const value = d[line.dataKey];
        if (typeof value === "number") {
          cumulative += value;
        }
      }
      offsets.set(i, pointOffsets);
    }
    return offsets;
  }, [data, lines, stacked]);

  const columnWidth = useMemo(() => {
    if (data.length < 1) {
      return 0;
    }
    return isHorizontal ? innerHeight / data.length : innerWidth / data.length;
  }, [innerWidth, innerHeight, data.length, isHorizontal]);

  const fakeTimeScale = useMemo(() => {
    const now = Date.now();
    const start = now - data.length * 24 * 60 * 60 * 1000;
    const scale = {
      ...categoryScale,
      domain: () => [new Date(start), new Date(now)],
      range: () => [0, innerWidth] as [number, number],
      invert: (x: number) => new Date(start + (x / innerWidth) * (now - start)),
      copy: () => scale,
    };
    return scale;
  }, [categoryScale, innerWidth, data.length]);

  const [revealKey, setRevealKey] = useState({
    animationDuration,
    revealSignature,
    status,
  });
  if (
    revealKey.animationDuration !== animationDuration ||
    revealKey.revealSignature !== revealSignature ||
    revealKey.status !== status
  ) {
    setRevealKey({ animationDuration, revealSignature, status });
    setRevealEpoch((n) => n + 1);
    setIsLoaded(animationDuration <= 0 && status !== "loading");
  }

  const staggered = data.length > 1;
  useEffect(() => {
    if (revealKey.status === "loading") {
      return;
    }
    const duration = revealKey.animationDuration;
    const staggerMs = staggered ? duration * 0.4 : 0;
    const timer = setTimeout(() => {
      setIsLoaded(true);
    }, duration + staggerMs);
    return () => clearTimeout(timer);
  }, [revealKey, staggered]);

  useEffect(() => {
    onPhaseChange?.(isLoaded ? "ready" : "revealing");
  }, [isLoaded, onPhaseChange]);

  const buildTooltipAt = useCallback(
    (clampedIndex: number): TooltipData | null => {
      const d = data[clampedIndex];

      if (!d) {
        return null;
      }

      const yPositions: Record<string, number> = {};
      const xPositions: Record<string, number> = {};
      const barPos = categoryScale(categoryKey(d)) ?? 0;

      if (isHorizontal) {
        const seriesCount = lines.length;
        const groupGap = seriesCount > 1 ? 4 : 0;
        const individualBarHeight =
          seriesCount > 0 ? (bandWidth - groupGap * (seriesCount - 1)) / seriesCount : bandWidth;

        if (stacked) {
          let cumulative = 0;
          for (const line of lines) {
            const value = d[line.dataKey];
            if (typeof value === "number") {
              cumulative += value;
              const axisScale = yScales[normalizeYAxisId(line.yAxisId)] ?? valueScale;
              xPositions[line.dataKey] = axisScale(cumulative) ?? 0;
              yPositions[line.dataKey] = barPos + bandWidth / 2;
            }
          }
        } else {
          lines.forEach((line, idx) => {
            const value = d[line.dataKey];
            if (typeof value === "number") {
              const axisScale = yScales[normalizeYAxisId(line.yAxisId)] ?? valueScale;
              xPositions[line.dataKey] = axisScale(value) ?? 0;
              yPositions[line.dataKey] =
                barPos + idx * (individualBarHeight + groupGap) + individualBarHeight / 2;
            }
          });
        }
      } else if (stacked) {
        let cumulative = 0;
        let seriesIdx = 0;
        for (const line of lines) {
          const value = d[line.dataKey];
          if (typeof value === "number") {
            cumulative += value;
            const axisScale = yScales[normalizeYAxisId(line.yAxisId)] ?? primaryYScale;
            const gapOffset = seriesIdx * stackGap;
            yPositions[line.dataKey] = (axisScale(cumulative) ?? 0) - gapOffset;
            seriesIdx++;
          }
        }
      } else {
        const seriesCount = lines.length;
        const groupGap = seriesCount > 1 ? 4 : 0;
        const individualBarWidth =
          seriesCount > 0 ? (bandWidth - groupGap * (seriesCount - 1)) / seriesCount : bandWidth;

        lines.forEach((line, idx) => {
          const value = d[line.dataKey];
          if (typeof value === "number") {
            const axisScale = yScales[normalizeYAxisId(line.yAxisId)] ?? primaryYScale;
            const baselineY = axisScale(0) ?? innerHeight;
            const valueY = axisScale(value) ?? 0;
            const barLengthPx = baselineY - valueY;

            if (squareSnap && !isHorizontal && value > 0) {
              yPositions[line.dataKey] = topSquareCenterY({
                baselineY,
                barLengthPx,
                squareSize: individualBarWidth,
                gap: squareSnap.squareGap,
                fit: squareSnap.fit,
              });
            } else {
              yPositions[line.dataKey] = valueY;
            }

            xPositions[line.dataKey] =
              barPos + idx * (individualBarWidth + groupGap) + individualBarWidth / 2;
          }
        });
      }

      let tooltipX: number;
      if (isHorizontal) {
        const maxX = Math.max(...Object.values(xPositions), valueScale(0) ?? 0);
        tooltipX = maxX;
      } else {
        tooltipX = barPos + bandWidth / 2;
      }

      return {
        point: d,
        index: clampedIndex,
        x: tooltipX,
        yPositions,
        xPositions: Object.keys(xPositions).length > 0 ? xPositions : undefined,
      };
    },
    [
      categoryScale,
      valueScale,
      data,
      lines,
      categoryKey,
      bandWidth,
      isHorizontal,
      stacked,
      stackGap,
      yScales,
      primaryYScale,
      squareSnap,
      innerHeight,
    ],
  );

  const handleMouseMove = useCallback(
    (event: React.MouseEvent<SVGElement>) => {
      const point = localPoint(event);
      if (!point) {
        return;
      }

      const pos = isHorizontal ? point.y - margin.top : point.x - margin.left;

      const bandIndex = Math.floor(pos / columnWidth);
      const clampedIndex = Math.max(0, Math.min(data.length - 1, bandIndex));
      const tooltip = buildTooltipAt(clampedIndex);
      if (tooltip) {
        scheduleTooltip(tooltip);
      }
    },
    [
      buildTooltipAt,
      columnWidth,
      data.length,
      isHorizontal,
      margin.left,
      margin.top,
      scheduleTooltip,
    ],
  );

  // Live data swaps rows under a still pointer and the dedupe key is unchanged: rebuild.
  useEffect(() => {
    setTooltipData((prev) => (prev === null ? prev : buildTooltipAt(prev.index)));
    resetTooltipDedupe();
  }, [buildTooltipAt, setTooltipData, resetTooltipDedupe]);

  const handleMouseLeave = useCallback(() => {
    clearTooltip();
  }, [clearTooltip]);

  const canInteract = isLoaded;

  const plotRef = useRef<SVGGElement>(null);
  const pointerInPlotRef = useRef(false);
  const handlePlotMouseMove = (event: React.MouseEvent<SVGSVGElement>) => {
    const target = event.target;
    const inPlot = target instanceof Node && plotRef.current?.contains(target) === true;
    if (inPlot) {
      handleMouseMove(event);
    } else if (pointerInPlotRef.current) {
      handleMouseLeave();
    }
    pointerInPlotRef.current = inPlot;
  };
  const handlePlotMouseLeave = () => {
    if (pointerInPlotRef.current) {
      handleMouseLeave();
    }
    pointerInPlotRef.current = false;
  };

  const defsChildren: ReactElement[] = [];
  const clipExcludedChildren: ReactElement[] = [];
  const underlayChildren: ReactElement[] = [];
  const preOverlayChildren: ReactElement[] = [];
  const seriesOverlayChildren: ReactElement[] = [];
  const postOverlayChildren: ReactElement[] = [];

  forEachChartChild(children, (child) => {
    const resolvedChild = resolveChartChildElement(child);

    if (isGradientDefComponent(child)) {
      defsChildren.push(child);
    } else if (isPatternDefComponent(child)) {
      preOverlayChildren.push(child);
    } else if (isPostOverlayComponent(resolvedChild)) {
      postOverlayChildren.push(child);
    } else if (isClipExcludedComponent(resolvedChild)) {
      clipExcludedChildren.push(child);
    } else if (isUnderlayComponent(resolvedChild)) {
      underlayChildren.push(child);
    } else if (isSeriesOverlayComponent(resolvedChild)) {
      seriesOverlayChildren.push(child);
    } else {
      preOverlayChildren.push(child);
    }
  });

  const referenceAreas = useMemo(() => extractReferenceAreaConfigs(children), [children]);

  const contextValue = {
    ...DEFAULT_CHART_LIFECYCLE,
    chartPhase: resolveRestingChartPhase(status),
    chartStatus: status,
    data,
    renderData: data,
    xScale: fakeTimeScale as unknown as ScaleTime<number, number>,
    yScale: isHorizontal ? valueScale : primaryYScale,
    yScales,
    width,
    height,
    innerWidth,
    innerHeight,
    margin,
    columnWidth,
    tooltipData,
    setTooltipData,
    containerRef,
    lines,
    referenceAreas,
    isLoaded,
    animationDuration,
    animationEasing,
    enterTransition,
    revealEpoch,
    xAccessor: xAccessorDate,
    dateLabels,
    barScale: categoryScale,
    bandWidth,
    hoveredBarIndex,
    barXAccessor: categoryKey,
    orientation,
    stacked,
    stackOffsets,
    squareSnap,
  };

  return (
    <ChartProvider value={contextValue}>
      <svg
        aria-hidden="true"
        className="overflow-visible"
        height={height}
        onMouseLeave={canInteract ? handlePlotMouseLeave : undefined}
        onMouseMove={canInteract ? handlePlotMouseMove : undefined}
        width={width}
      >
        {defsChildren.length > 0 && <defs>{defsChildren}</defs>}

        <rect fill="transparent" height={height} width={width} x={0} y={0} />

        <g
          ref={plotRef}
          style={{ cursor: canInteract ? "crosshair" : "default" }}
          transform={`translate(${margin.left},${margin.top})`}
        >
          <rect fill="transparent" height={innerHeight} width={innerWidth} x={0} y={0} />

          {renderKeyedChartLayers(clipExcludedChildren)}
          {renderKeyedChartLayers(underlayChildren)}
          {status === "loading" ? (
            <BarLoadingSkeleton
              barCount={data.length || FALLBACK_LOADING_BARS}
              fill={effectiveLoadingFill}
              innerHeight={innerHeight}
              innerWidth={innerWidth}
            />
          ) : (
            <>
              {renderKeyedChartLayers(preOverlayChildren)}
              {renderKeyedChartLayers(seriesOverlayChildren)}
            </>
          )}

          {renderKeyedChartLayers(postOverlayChildren)}
        </g>
      </svg>
    </ChartProvider>
  );
});

export function BarChart({
  data,
  xDataKey = "name",
  margin: marginProp,
  animationDuration = 1100,
  animationEasing = DEFAULT_ANIMATION_EASING,
  enterTransition,
  revealSignature,
  aspectRatio = "2 / 1",
  className = "",
  barGap = 0.2,
  barWidth,
  orientation = "vertical",
  stacked = false,
  stackGap = 0,
  squareSnap,
  children,
  onPhaseChange,
  status = "ready",
  loadingFill,
}: BarChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const margin = { ...DEFAULT_MARGIN, ...marginProp };

  return (
    <LazyMotion features={domAnimation}>
      <div
        className={cn("relative w-full overflow-visible", className)}
        ref={containerRef}
        style={{ aspectRatio }}
      >
        <ParentSize debounceTime={10}>
          {({ width, height }) => (
            <ChartInner
              animationDuration={animationDuration}
              animationEasing={animationEasing}
              barGap={barGap}
              barWidthProp={barWidth}
              containerRef={containerRef}
              data={data}
              enterTransition={enterTransition}
              height={height}
              loadingFill={loadingFill}
              margin={margin}
              onPhaseChange={onPhaseChange}
              orientation={orientation}
              revealSignature={revealSignature}
              squareSnap={squareSnap}
              stacked={stacked}
              stackGap={stackGap}
              status={status}
              width={width}
              xDataKey={xDataKey}
            >
              {children}
            </ChartInner>
          )}
        </ParentSize>
      </div>
    </LazyMotion>
  );
}

BarChart.displayName = "BarChart";
