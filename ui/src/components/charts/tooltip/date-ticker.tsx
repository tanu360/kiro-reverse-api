"use client";

import { domAnimation, LazyMotion, type MotionValue, m, useSpring } from "motion/react";
import { memo, type RefObject, useLayoutEffect, useMemo, useRef } from "react";
import { usePrefersReducedMotion } from "@/hooks/use-prefers-reduced-motion";

// Must match the h-4 ticker row inside the h-5 pill.
const TICKER_ITEM_HEIGHT = 16;
const TICKER_PILL_CLASS_NAME =
  "h-5 overflow-hidden rounded-md bg-inverse px-2 py-0.5 font-medium font-mono text-2xs text-inverse-foreground tabular-nums floating-shadow";
const TICKER_SPRING = { stiffness: 400, damping: 35 };
const COMPACT_TICKER_THRESHOLD = 60;

function driveSpring(value: MotionValue<number>, target: number, instant: boolean) {
  if (instant) {
    value.jump(target);
  } else {
    value.set(target);
  }
}

interface TickerSegment {
  value: string;
  key: string;
  startIndex: number;
}

function toSegments(values: readonly string[]): TickerSegment[] {
  const segments: TickerSegment[] = [];
  values.forEach((value, index) => {
    if (segments.at(-1)?.value !== value) {
      segments.push({ value, key: `${value}-${index}`, startIndex: index });
    }
  });
  return segments;
}

function segmentIndexAt(segments: readonly TickerSegment[], index: number, total: number) {
  if (index < 0 || index >= total) {
    return 0;
  }
  for (let i = segments.length - 1; i >= 0; i--) {
    const segment = segments[i];
    if (segment && segment.startIndex <= index) {
      return i;
    }
  }
  return 0;
}

function useActiveItemWidth(
  stackRef: RefObject<HTMLElement | null>,
  items: readonly unknown[],
  activeIndex: number,
  width: MotionValue<number>,
  reduceMotion: boolean,
  cacheKey?: string,
) {
  const widthsRef = useRef<number[]>([]);
  const activeIndexRef = useRef(activeIndex);
  const widthCacheRef = useRef<Map<string, number[]> | null>(null);
  const cacheKeyRef = useRef(cacheKey);
  const fontsPendingRef = useRef(false);
  const mountedRef = useRef(true);
  const measureRef = useRef<((snap: boolean) => void) | null>(null);
  useLayoutEffect(() => {
    activeIndexRef.current = activeIndex;
    cacheKeyRef.current = cacheKey;
  });

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useLayoutEffect(() => {
    const measure = (snap: boolean) => {
      const stack = stackRef.current;
      if (!(mountedRef.current && stack)) {
        return;
      }
      const nodes = stack.querySelectorAll<HTMLElement>("[data-ticker-item]");
      widthsRef.current = items.map((_, index) => nodes[index]?.getBoundingClientRect().width ?? 0);
      const key = cacheKeyRef.current;
      if (key !== undefined) {
        widthCacheRef.current ??= new Map();
        widthCacheRef.current.set(key, widthsRef.current);
      }
      const next = widthsRef.current[activeIndexRef.current];
      if (next === undefined) {
        return;
      }
      driveSpring(width, next, snap || reduceMotion);
    };
    measureRef.current = measure;

    const cached = cacheKey === undefined ? undefined : widthCacheRef.current?.get(cacheKey);
    if (cached) {
      widthsRef.current = cached;
      const next = cached[activeIndexRef.current];
      if (next !== undefined) {
        driveSpring(width, next, reduceMotion);
      }
    } else {
      measure(widthsRef.current.length === 0);
    }

    // Measuring can start a web-font load (unicode-range face): re-measure once it lands.
    const fonts = typeof document === "undefined" ? undefined : document.fonts;
    if (fonts && fonts.status === "loading" && !fontsPendingRef.current) {
      fontsPendingRef.current = true;
      fonts.ready.then(() => {
        fontsPendingRef.current = false;
        widthCacheRef.current?.clear();
        measureRef.current?.(false);
      });
    }
  }, [stackRef, items, width, reduceMotion, cacheKey]);

  useLayoutEffect(() => {
    const target = widthsRef.current[activeIndex];
    if (target !== undefined) {
      driveSpring(width, target, reduceMotion);
    }
  }, [activeIndex, width, reduceMotion]);
}

interface DateTickerProps {
  currentIndex: number;
  labels: string[];
  visible: boolean;
}

const DateTickerCompact = memo(function DateTickerCompact({
  currentIndex,
  labels,
}: Omit<DateTickerProps, "visible">) {
  const reduceMotion = usePrefersReducedMotion();
  const label = labels[currentIndex] ?? labels[0] ?? "";
  const labelItems = useMemo(() => [label], [label]);
  const stackRef = useRef<HTMLDivElement>(null);
  const width = useSpring(0, TICKER_SPRING);
  useActiveItemWidth(stackRef, labelItems, 0, width, reduceMotion, label);

  return (
    <div className={TICKER_PILL_CLASS_NAME}>
      <m.div className="relative h-4" style={{ width }}>
        <m.div
          className="absolute top-0 left-1/2 flex h-4 items-center"
          ref={stackRef}
          style={{ x: "-50%" }}
        >
          <span className="whitespace-nowrap" data-ticker-item>
            {label}
          </span>
        </m.div>
      </m.div>
    </div>
  );
});

const DateTickerInner = memo(function DateTickerInner({
  currentIndex,
  labels,
}: Omit<DateTickerProps, "visible">) {
  const reduceMotion = usePrefersReducedMotion();

  const parsedLabels = useMemo(() => {
    return labels.map((label) => {
      const parts = label.split(" ");
      return { month: parts[0] || "", day: parts[1] || "" };
    });
  }, [labels]);

  const monthSegments = useMemo(
    () => toSegments(parsedLabels.map((label) => label.month)),
    [parsedLabels],
  );
  const daySegments = useMemo(
    () => toSegments(parsedLabels.map((label) => label.day)),
    [parsedLabels],
  );

  const currentMonthIndex = segmentIndexAt(monthSegments, currentIndex, parsedLabels.length);
  const currentDayIndex = segmentIndexAt(daySegments, currentIndex, parsedLabels.length);

  const dayY = useSpring(0, TICKER_SPRING);
  const monthY = useSpring(0, TICKER_SPRING);

  const monthStackRef = useRef<HTMLDivElement>(null);
  const dayStackRef = useRef<HTMLDivElement>(null);
  const monthWidth = useSpring(0, TICKER_SPRING);
  const dayWidth = useSpring(0, TICKER_SPRING);
  useActiveItemWidth(monthStackRef, monthSegments, currentMonthIndex, monthWidth, reduceMotion);
  useActiveItemWidth(dayStackRef, daySegments, currentDayIndex, dayWidth, reduceMotion);

  useLayoutEffect(() => {
    driveSpring(dayY, -currentDayIndex * TICKER_ITEM_HEIGHT, reduceMotion);
  }, [currentDayIndex, dayY, reduceMotion]);

  useLayoutEffect(() => {
    driveSpring(monthY, -currentMonthIndex * TICKER_ITEM_HEIGHT, reduceMotion);
  }, [currentMonthIndex, monthY, reduceMotion]);

  return (
    <div className={TICKER_PILL_CLASS_NAME}>
      <div className="relative h-4 overflow-hidden">
        <div className="flex items-center justify-center gap-1">
          <m.div className="relative h-4 overflow-hidden" style={{ width: monthWidth }}>
            <m.div
              className="absolute top-0 left-1/2 flex flex-col items-center"
              ref={monthStackRef}
              style={{ x: "-50%", y: monthY }}
            >
              {monthSegments.map((segment) => (
                <div
                  className="flex h-4 shrink-0 items-center justify-center"
                  data-ticker-item
                  key={segment.key}
                >
                  <span className="whitespace-nowrap">{segment.value}</span>
                </div>
              ))}
            </m.div>
          </m.div>

          <m.div className="relative h-4 overflow-hidden" style={{ width: dayWidth }}>
            <m.div
              className="absolute top-0 left-1/2 flex flex-col items-center"
              ref={dayStackRef}
              style={{ x: "-50%", y: dayY }}
            >
              {daySegments.map((segment) => (
                <div
                  className="flex h-4 shrink-0 items-center justify-center"
                  data-ticker-item
                  key={segment.key}
                >
                  <span className="whitespace-nowrap">{segment.value}</span>
                </div>
              ))}
            </m.div>
          </m.div>
        </div>
      </div>
    </div>
  );
});

export function DateTicker({ currentIndex, labels, visible }: DateTickerProps) {
  if (!visible || labels.length === 0) {
    return null;
  }

  const canSplit = labels.every((label) => label.split(" ").length === 2);

  return (
    <LazyMotion features={domAnimation}>
      {labels.length > COMPACT_TICKER_THRESHOLD || !canSplit ? (
        <DateTickerCompact currentIndex={currentIndex} labels={labels} />
      ) : (
        <DateTickerInner currentIndex={currentIndex} labels={labels} />
      )}
    </LazyMotion>
  );
}

DateTicker.displayName = "DateTicker";
