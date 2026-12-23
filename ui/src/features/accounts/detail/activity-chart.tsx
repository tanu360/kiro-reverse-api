import { type JSX, memo, useCallback, useMemo } from "react";
import { AreaSparkline } from "@/components/charts/sparkline";

const IDLE_COLOR = "color-mix(in oklab, var(--muted-foreground) 45%, transparent)";

interface ActivityPoint {
  reqs: number;
  failures: number;
}

export default memo(function ActivityChart({
  data,
  height,
  onHover,
  idle = false,
}: {
  data: readonly ActivityPoint[];
  height: number;
  onHover: (index: number | null) => void;
  idle?: boolean;
}): JSX.Element {
  const peak = useMemo(() => Math.max(1, ...data.map((point) => point.reqs)), [data]);
  const domain = useMemo((): [number, number] => [0, peak], [peak]);
  const hasFailures = data.some((point) => point.failures > 0);
  const onHoverChange = useCallback(
    (index: number | null) => {
      onHover(index);
    },
    [onHover],
  );
  return (
    <div aria-hidden="true" className="relative">
      <AreaSparkline
        animate
        color={idle ? IDLE_COLOR : "var(--chart-1)"}
        crosshair="dashed"
        data={data}
        dataKey="reqs"
        dot
        fill="solid"
        fillOpacity={idle ? 0 : 0.14}
        height={height}
        onHoverChange={onHoverChange}
        strokeWidth={1.75}
        yDomain={domain}
      />
      {hasFailures ? (
        <div className="pointer-events-none absolute inset-0">
          <AreaSparkline
            animate
            color="var(--chart-negative)"
            data={data}
            dataKey="failures"
            fill="solid"
            fillOpacity={0.55}
            height={height}
            interactive={false}
            strokeWidth={0}
            yDomain={domain}
          />
        </div>
      ) : null}
    </div>
  );
});
