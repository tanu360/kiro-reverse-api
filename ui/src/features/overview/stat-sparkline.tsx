import type { JSX } from "react";
import { AreaSparkline } from "@/components/charts/sparkline";
import { STAT_TREND_HEIGHT } from "@/components/shared/stat-card";

export interface StatSparklineProps {
  data: readonly { value: number }[];
  color?: string;
  idle?: boolean;
  height?: number;
  animate: boolean;
}

const AREA_IDLE_COLOR = "color-mix(in oklab, var(--muted-foreground) 60%, transparent)";

export default function StatSparkline({
  data,
  color,
  idle = false,
  height = STAT_TREND_HEIGHT.inline,
  animate,
}: StatSparklineProps): JSX.Element {
  return (
    <AreaSparkline
      animate={animate}
      color={idle ? AREA_IDLE_COLOR : color}
      data={data}
      dataKey="value"
      fillOpacity={0.35}
      height={height}
      interactive={false}
      strokeWidth={1.75}
      yDomain={[0, undefined]}
    />
  );
}
