"use client";

import { AnimatePresence, m, type Variants } from "motion/react";
import { memo, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { usePrefersReducedMotion } from "@/hooks/use-prefers-reduced-motion";
import {
  useChartPortalContainer,
  useChartStable,
  useSettledYScale,
  useYScale,
} from "./chart-context";
import { normalizeYAxisId } from "./y-axis-scales";
import { resolveYAxisTickCount, tickLabels, Y_AXIS_DEFAULT_TICK_COUNT } from "./y-axis-ticks";

const Y_AXIS_LABEL_SHIFT_PX = 8;
const Y_AXIS_LABEL_EASE_OUT = [0.23, 1, 0.32, 1] as const;
const Y_AXIS_LABEL_ENTER_S = 0.4;
const Y_AXIS_LABEL_EXIT_S = 0.25;
const Y_AXIS_LABEL_CLIP_BLEED_PX = 12;
const Y_AXIS_LABEL_STAGGER_S = 0.05;
const Y_AXIS_LABEL_GAP_PX = 8;

type LabelDrift = -1 | 1;

interface LabelMotion {
  drift: LabelDrift;
  reducedMotion: boolean;
}

const labelVariants: Variants = {
  hidden: ({ drift }: LabelMotion) => ({
    opacity: 0,
    y: -drift * Y_AXIS_LABEL_SHIFT_PX,
  }),
  visible: { opacity: 1, y: 0 },
  exit: ({ drift, reducedMotion }: LabelMotion) => ({
    opacity: 0,
    y: drift * Y_AXIS_LABEL_SHIFT_PX,
    transition: {
      duration: reducedMotion ? 0 : Y_AXIS_LABEL_EXIT_S,
      ease: Y_AXIS_LABEL_EASE_OUT,
    },
  }),
};

interface YAxisProps {
  yAxisId?: string | number;
  side?: "left" | "right";
  tickValues?: readonly number[];
  numTicks?: number;
  formatLargeNumbers?: boolean;
  formatValue?: (value: number) => string;
}

function resolveReferenceDataRange(
  y1: number | undefined,
  y2: number | undefined,
  domain: [number, number],
): [number, number] {
  const dMin = Math.min(domain[0], domain[1]);
  const dMax = Math.max(domain[0], domain[1]);
  const low = y1 ?? dMin;
  const high = y2 ?? dMax;
  return [Math.min(low, high), Math.max(low, high)];
}

function resolveTickLabelColor(
  tickY: number,
  axisId: string,
  yScale: ReturnType<typeof useYScale>,
  referenceAreas: ReturnType<typeof useChartStable>["referenceAreas"],
): string | undefined {
  for (const area of referenceAreas) {
    if (!area.axisLabelColor) {
      continue;
    }
    if (normalizeYAxisId(area.yAxisId) !== axisId) {
      continue;
    }
    const [low, high] = resolveReferenceDataRange(
      area.y1,
      area.y2,
      yScale.domain() as [number, number],
    );
    const topPixel = yScale(high) ?? 0;
    const bottomPixel = yScale(low) ?? 0;
    const bandTop = Math.min(topPixel, bottomPixel);
    const bandBottom = Math.max(topPixel, bottomPixel);
    if (tickY >= bandTop && tickY <= bandBottom) {
      return area.axisLabelColor;
    }
  }
  return undefined;
}

export function YAxis(props: YAxisProps) {
  const { containerRef } = useChartStable();

  const container = useChartPortalContainer(containerRef);
  if (!container) {
    return null;
  }

  return <YAxisInner {...props} container={container} />;
}

const YAxisInner = memo(function YAxisInner({
  yAxisId,
  side = "left",
  tickValues: tickValuesProp,
  numTicks = Y_AXIS_DEFAULT_TICK_COUNT,
  formatLargeNumbers = true,
  formatValue,
  container,
}: YAxisProps & { container: HTMLDivElement }) {
  const { margin, referenceAreas } = useChartStable();
  const yScale = useYScale(yAxisId);
  // Ticks use the target domain so a y-domain tween swaps labels once, not every frame.
  const settledYScale = useSettledYScale(yAxisId);
  const reducedMotion = usePrefersReducedMotion();
  const isLeft = side === "left";
  const axisId = normalizeYAxisId(yAxisId);

  const [settledMin, settledMax] = settledYScale.domain() as [number, number];
  const settledSpan = settledMax - settledMin;
  const [prevSettledSpan, setPrevSettledSpan] = useState(settledSpan);
  const [drift, setDrift] = useState<LabelDrift>(-1);
  if (settledSpan !== prevSettledSpan) {
    setPrevSettledSpan(settledSpan);
    setDrift(settledSpan < prevSettledSpan ? -1 : 1);
  }

  const tickValuesKey = tickValuesProp?.join(",");
  const tickValues = useMemo(
    () =>
      tickValuesKey === undefined
        ? settledYScale.ticks(resolveYAxisTickCount(numTicks))
        : tickValuesKey.split(",").filter(Boolean).map(Number),
    [settledYScale, numTicks, tickValuesKey],
  );

  const ticks = useMemo(() => {
    const labels = tickLabels(tickValues, formatLargeNumbers, formatValue);
    return tickValues.map((value, index) => {
      const y = (yScale(value) ?? 0) + margin.top;
      return {
        value,
        y,
        label: labels[index],
        labelColor: resolveTickLabelColor(y - margin.top, axisId, yScale, referenceAreas),
      };
    });
  }, [tickValues, yScale, margin.top, formatLargeNumbers, formatValue, axisId, referenceAreas]);

  return createPortal(
    <div className="pointer-events-none absolute inset-0" data-slot="chart-y-axis">
      <div
        className="absolute overflow-hidden"
        style={{
          top: -Y_AXIS_LABEL_CLIP_BLEED_PX,
          bottom: -Y_AXIS_LABEL_CLIP_BLEED_PX,
          ...(isLeft ? { left: 0, width: margin.left } : { right: 0, width: margin.right }),
        }}
      >
        <AnimatePresence custom={{ drift, reducedMotion } satisfies LabelMotion} initial={false}>
          {ticks.map((tick, index) => {
            const cascadeIndex = drift < 0 ? index : ticks.length - 1 - index;
            return (
              <m.div
                animate="visible"
                className="absolute flex h-0 items-center"
                custom={{ drift, reducedMotion } satisfies LabelMotion}
                exit="exit"
                initial="hidden"
                key={tick.value}
                style={{
                  top: tick.y + Y_AXIS_LABEL_CLIP_BLEED_PX,
                  ...(isLeft
                    ? {
                        right: 0,
                        justifyContent: "flex-end",
                        paddingRight: Y_AXIS_LABEL_GAP_PX,
                      }
                    : {
                        left: 0,
                        justifyContent: "flex-start",
                        paddingLeft: Y_AXIS_LABEL_GAP_PX,
                      }),
                }}
                transition={
                  reducedMotion
                    ? { duration: 0 }
                    : {
                        delay: cascadeIndex * Y_AXIS_LABEL_STAGGER_S,
                        duration: Y_AXIS_LABEL_ENTER_S,
                        ease: Y_AXIS_LABEL_EASE_OUT,
                      }
                }
                variants={labelVariants}
              >
                <span
                  className="chart-tick whitespace-nowrap"
                  style={tick.labelColor ? { color: tick.labelColor } : undefined}
                >
                  {tick.label}
                </span>
              </m.div>
            );
          })}
        </AnimatePresence>
      </div>
    </div>,
    container,
  );
});

YAxis.displayName = "YAxis";
