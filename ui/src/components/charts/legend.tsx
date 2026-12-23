"use client";

import {
  cloneElement,
  createContext,
  isValidElement,
  type ReactElement,
  type ReactNode,
  useContext,
  useState,
} from "react";
import { numberFormat } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useOptionalChartLegendHover } from "./chart-legend-hover";
import { ShareBar } from "./share-bar";

type LegendMarkerVariant = "dot" | "line" | "dashed";

export interface LegendItemData {
  label: string;
  value?: number;
  maxValue?: number;
  color: string;
  marker?: LegendMarkerVariant;
  key?: string;
  hidden?: boolean;
}

interface LegendContextValue {
  items: LegendItemData[];
  hoveredIndex: number | null;
  setHoveredIndex: (index: number | null) => void;
  onToggle?: (key: string) => void;
}

interface LegendItemContextValue {
  item: LegendItemData;
  index: number;
  isHovered: boolean;
  isFaded: boolean;
  percentage: number;
}

const LegendContext = createContext<LegendContextValue | null>(null);
const LegendItemContext = createContext<LegendItemContextValue | null>(null);

function useLegend(): LegendContextValue {
  const context = useContext(LegendContext);
  if (!context) {
    throw new Error("useLegend must be used within a <Legend> component.");
  }
  return context;
}

export function useLegendItem(): LegendItemContextValue {
  const context = useContext(LegendItemContext);
  if (!context) {
    throw new Error("useLegendItem must be used within a <Legend> item.");
  }
  return context;
}

interface LegendProps {
  items: LegendItemData[];
  hoveredIndex?: number | null;
  onHoverChange?: (index: number | null) => void;
  onToggle?: (key: string) => void;
  orientation?: "horizontal" | "vertical";
  className?: string;
  "aria-label"?: string;
  children?: ReactElement;
}

const defaultTemplate = (
  <LegendItem>
    <LegendMarker />
    <LegendLabel />
    <LegendValue />
  </LegendItem>
);

export function Legend({
  items,
  hoveredIndex: controlledIndex,
  onHoverChange,
  onToggle,
  orientation = "horizontal",
  className,
  "aria-label": ariaLabel,
  children,
}: LegendProps) {
  const shared = useOptionalChartLegendHover();
  const [internalIndex, setInternalIndex] = useState<number | null>(null);

  let hoveredIndex: number | null;
  let setHoveredIndex: (index: number | null) => void;
  if (controlledIndex !== undefined) {
    hoveredIndex = controlledIndex;
    setHoveredIndex = (index) => onHoverChange?.(index);
  } else if (shared) {
    hoveredIndex = shared.hoveredIndex;
    setHoveredIndex = (index) => {
      shared.setHoveredIndex(index);
      onHoverChange?.(index);
    };
  } else {
    hoveredIndex = internalIndex;
    setHoveredIndex = (index) => {
      setInternalIndex(index);
      onHoverChange?.(index);
    };
  }

  const template = isValidElement(children) ? children : defaultTemplate;

  return (
    <LegendContext.Provider
      value={{
        items,
        hoveredIndex,
        setHoveredIndex,
        onToggle: items.length > 1 ? onToggle : undefined,
      }}
    >
      <ul
        aria-label={ariaLabel}
        className={cn(
          "m-0 flex list-none p-0",
          orientation === "horizontal"
            ? "flex-wrap items-center gap-x-4 gap-y-1"
            : "flex-col gap-1",
          className,
        )}
        data-slot="chart-legend"
      >
        {items.map((item, index) => {
          const percentage =
            item.maxValue && item.value !== undefined ? (item.value / item.maxValue) * 100 : 0;
          return (
            <LegendItemContext.Provider
              key={item.key ?? item.label}
              value={{
                item,
                index,
                isHovered: hoveredIndex === index,
                isFaded: hoveredIndex !== null && hoveredIndex !== index,
                percentage,
              }}
            >
              {cloneElement(template)}
            </LegendItemContext.Provider>
          );
        })}
      </ul>
    </LegendContext.Provider>
  );
}

Legend.displayName = "Legend";

interface LegendItemProps {
  className?: string;
  children: ReactNode;
}

export function LegendItem({ className, children }: LegendItemProps) {
  const { setHoveredIndex, onToggle } = useLegend();
  const { item, index, isHovered, isFaded } = useLegendItem();
  const { hidden = false } = item;

  return (
    <li
      className={cn(
        "flex min-w-0 items-center gap-1.5 transition-opacity duration-150 ease-out",
        isFaded && !hidden && "opacity-50",
        className,
      )}
      data-faded={isFaded ? "" : undefined}
      data-hovered={isHovered ? "" : undefined}
      data-slot="chart-legend-item"
      onPointerEnter={() => {
        setHoveredIndex(hidden ? null : index);
      }}
      onPointerLeave={() => {
        setHoveredIndex(null);
      }}
    >
      {onToggle ? (
        <button
          aria-pressed={!hidden}
          className="focus-outline -mx-1.5 -my-1 flex min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 pointer-coarse:-my-2 pointer-coarse:py-2"
          onClick={() => {
            onToggle(item.key ?? item.label);
            setHoveredIndex(null);
          }}
          type="button"
        >
          {children}
        </button>
      ) : (
        children
      )}
    </li>
  );
}

LegendItem.displayName = "LegendItem";

interface LegendMarkerProps {
  variant?: LegendMarkerVariant;
  className?: string;
}

export function LegendMarker({ variant, className }: LegendMarkerProps) {
  const { item } = useLegendItem();
  const shape = variant ?? item.marker ?? "dot";
  const color = item.hidden ? "var(--muted-foreground)" : item.color;

  if (shape === "dot") {
    return (
      <span
        aria-hidden
        className={cn("size-2 shrink-0 rounded-full", item.hidden && "border", className)}
        style={item.hidden ? { borderColor: color } : { backgroundColor: color }}
      />
    );
  }

  const dashed = shape === "dashed";
  return (
    <svg
      aria-hidden
      className={cn("h-0.5 w-3.5 shrink-0 overflow-visible", className)}
      preserveAspectRatio="none"
      viewBox="0 0 14 2"
    >
      <line
        stroke={color}
        strokeDasharray={dashed ? "3 2.5" : undefined}
        strokeLinecap={dashed ? "butt" : "round"}
        strokeWidth={2}
        x1={dashed ? 0 : 1}
        x2={dashed ? 14 : 13}
        y1={1}
        y2={1}
      />
    </svg>
  );
}

LegendMarker.displayName = "LegendMarker";

interface LegendLabelProps {
  className?: string;
}

export function LegendLabel({ className }: LegendLabelProps) {
  const { item, isHovered } = useLegendItem();

  return (
    <span
      className={cn(
        "min-w-0 truncate text-meta text-muted-foreground transition-colors duration-150",
        isHovered && !item.hidden && "text-foreground",
        item.hidden && "line-through",
        className,
      )}
    >
      {item.label}
    </span>
  );
}

LegendLabel.displayName = "LegendLabel";

interface LegendValueProps {
  className?: string;
  showPercentage?: boolean;
  formatValue?: (value: number) => string;
  formatPercentage?: (percentage: number) => string;
}

export function LegendValue({
  className,
  showPercentage = false,
  formatValue,
  formatPercentage,
}: LegendValueProps) {
  const { lang } = useT();
  const { item, percentage } = useLegendItem();
  if (item.value === undefined) {
    return null;
  }

  return (
    <span
      className={cn(
        "inline-flex items-baseline gap-1.5 font-medium text-foreground text-meta tabular-nums",
        item.hidden && "font-normal text-muted-foreground",
        className,
      )}
    >
      <span>{formatValue ? formatValue(item.value) : numberFormat(lang).format(item.value)}</span>
      {showPercentage && item.maxValue ? (
        <span className="font-normal text-muted-foreground">
          {formatPercentage
            ? formatPercentage(percentage)
            : numberFormat(lang, { style: "percent", maximumFractionDigits: 0 }).format(
                percentage / 100,
              )}
        </span>
      ) : null}
    </span>
  );
}

LegendValue.displayName = "LegendValue";

interface LegendProgressProps {
  className?: string;
}

function LegendProgress({ className }: LegendProgressProps) {
  const { item } = useLegendItem();
  if (!item.maxValue || item.value === undefined) {
    return null;
  }

  return (
    <ShareBar className={className} color={item.color} max={item.maxValue} value={item.value} />
  );
}

LegendProgress.displayName = "LegendProgress";
