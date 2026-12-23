import type { CSSProperties, JSX } from "react";
import { cn } from "@/lib/utils";

const LINE = "M0 34 C 20 30, 34 18, 56 20 S 92 36, 116 30 S 150 10, 176 14 S 214 30, 240 22";
const AREA = `${LINE} L 240 48 L 0 48 Z`;

export function ChartSkeleton({
  className,
  style,
}: {
  className?: string;
  style?: CSSProperties;
}): JSX.Element {
  return (
    <svg
      aria-hidden="true"
      className={cn("block w-full animate-skeleton", className)}
      data-slot="chart-skeleton"
      preserveAspectRatio="none"
      style={style}
      viewBox="0 0 240 48"
    >
      <path d={AREA} fill="var(--skeleton)" fillOpacity={0.55} />
      <path
        d={LINE}
        fill="none"
        stroke="var(--skeleton)"
        strokeLinecap="round"
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

const BAR_HEIGHTS = [46, 62, 38, 70, 54, 80, 48, 66, 58, 74, 42, 60];

export function BarChartSkeleton({ className }: { className?: string }): JSX.Element {
  return (
    <div
      aria-hidden="true"
      className={cn("flex w-full animate-skeleton items-end gap-[3%]", className)}
      data-slot="chart-skeleton"
    >
      {BAR_HEIGHTS.map((height, index) => (
        <div
          className="flex-1 rounded-sm bg-skeleton"
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list that never reorders.
          key={index}
          style={{ height: `${height}%` }}
        />
      ))}
    </div>
  );
}
