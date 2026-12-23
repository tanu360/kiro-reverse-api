"use client";

import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";
import { noop } from "@/lib/utils";

interface ChartLegendHoverContextValue {
  hoveredIndex: number | null;
  setHoveredIndex: (index: number | null) => void;
}

const ChartLegendHoverContext = createContext<ChartLegendHoverContextValue | null>(null);

export function ChartLegendHoverProvider({
  hoveredIndex: controlledIndex,
  onHoverChange,
  children,
}: {
  hoveredIndex?: number | null;
  onHoverChange?: (index: number | null) => void;
  children: ReactNode;
}) {
  const [internalIndex, setInternalIndex] = useState<number | null>(null);
  const controlled = controlledIndex !== undefined;
  const hoveredIndex = controlled ? controlledIndex : internalIndex;
  const setHoveredIndex = useCallback(
    (index: number | null) => {
      if (!controlled) {
        setInternalIndex(index);
      }
      onHoverChange?.(index);
    },
    [controlled, onHoverChange],
  );
  const value = useMemo(() => ({ hoveredIndex, setHoveredIndex }), [hoveredIndex, setHoveredIndex]);

  return (
    <ChartLegendHoverContext.Provider value={value}>{children}</ChartLegendHoverContext.Provider>
  );
}

export function useOptionalChartLegendHover(): ChartLegendHoverContextValue | null {
  return useContext(ChartLegendHoverContext);
}

export function useChartLegendHover(): ChartLegendHoverContextValue {
  const context = useContext(ChartLegendHoverContext);
  return (
    context ?? {
      hoveredIndex: null,
      setHoveredIndex: noop,
    }
  );
}
