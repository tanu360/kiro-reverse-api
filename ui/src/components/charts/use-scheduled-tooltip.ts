"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

interface ScheduledTooltipControls<T> {
  tooltipData: T | null;
  setTooltipData: React.Dispatch<React.SetStateAction<T | null>>;
  scheduleTooltip: (tooltip: T, dedupeKey?: string) => void;
  clearTooltip: () => void;
  resetTooltipDedupe: () => void;
}

function defaultDedupeKey(tooltip: unknown): string {
  if (
    typeof tooltip === "object" &&
    tooltip !== null &&
    "index" in tooltip &&
    typeof tooltip.index === "number"
  ) {
    const { index, x, activeDataKey } = tooltip as {
      index: number;
      x?: number;
      activeDataKey?: string;
    };
    const suffix = activeDataKey === undefined ? "" : `:${activeDataKey}`;
    if (typeof x === "number") {
      return `${String(index)}:${String(Math.round(x))}${suffix}`;
    }
    return `${String(index)}${suffix}`;
  }
  return JSON.stringify(tooltip);
}

export function useScheduledTooltip<T>(
  setExternal?: React.Dispatch<React.SetStateAction<T | null>>,
): ScheduledTooltipControls<T> {
  const [tooltipData, setLocalTooltipData] = useState<T | null>(null);
  const setTooltipData = setExternal ?? setLocalTooltipData;
  const lastKeyRef = useRef<string | null>(null);
  const pendingRef = useRef<T | null>(null);
  const rafRef = useRef<number | null>(null);
  const pendingKeyRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  const commitTooltip = useCallback(
    (tooltip: T, dedupeKey: string) => {
      if (dedupeKey === lastKeyRef.current) {
        return;
      }
      lastKeyRef.current = dedupeKey;
      setTooltipData(tooltip);
    },
    [setTooltipData],
  );

  const scheduleTooltip = useCallback(
    (tooltip: T, dedupeKey?: string) => {
      const key = dedupeKey ?? defaultDedupeKey(tooltip);
      pendingRef.current = tooltip;
      pendingKeyRef.current = key;
      if (key === lastKeyRef.current) {
        return;
      }
      if (rafRef.current !== null) {
        return;
      }
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        const next = pendingRef.current;
        const nextKey = pendingKeyRef.current;
        if (next && nextKey) {
          // flushSync: a plain setState from rAF renders after the frame paints, one frame late.
          flushSync(() => {
            commitTooltip(next, nextKey);
          });
        }
      });
    },
    [commitTooltip],
  );

  const clearTooltip = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    pendingRef.current = null;
    pendingKeyRef.current = null;
    lastKeyRef.current = null;
    setTooltipData(null);
  }, [setTooltipData]);

  const resetTooltipDedupe = useCallback(() => {
    lastKeyRef.current = null;
  }, []);

  return {
    tooltipData,
    setTooltipData,
    scheduleTooltip,
    clearTooltip,
    resetTooltipDedupe,
  };
}
