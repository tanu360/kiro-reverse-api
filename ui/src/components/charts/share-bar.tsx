"use client";

import { cn } from "@/lib/utils";

interface ShareBarProps {
  value: number;
  max?: number;
  color: string;
  className?: string;
}

export function ShareBar({ value, max = 1, color, className }: ShareBarProps) {
  const ratio = max > 0 && Number.isFinite(value) ? value / max : 0;
  const width = Math.min(100, Math.max(0, ratio * 100));

  return (
    <span
      aria-hidden
      className={cn(
        "block h-1 w-full min-w-0 overflow-hidden rounded-full bg-chart-grid",
        className,
      )}
      data-slot="share-bar"
    >
      <span
        className="block h-full rounded-full transition-[width] duration-500 ease-out"
        style={{ width: `${String(width)}%`, backgroundColor: color }}
      />
    </span>
  );
}

ShareBar.displayName = "ShareBar";
