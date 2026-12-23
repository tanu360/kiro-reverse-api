import { type JSX, lazy, Suspense } from "react";
import { ChartSkeleton } from "@/components/shared/chart-skeleton";
import type { StatSparklineProps } from "./stat-sparkline";

const load = () => import("./stat-sparkline");
const StatSparkline = lazy(load);

void load();

export function LazySparkline(props: StatSparklineProps): JSX.Element {
  return (
    <Suspense fallback={<TrendPlaceholder />}>
      <StatSparkline {...props} />
    </Suspense>
  );
}

export function TrendPlaceholder(): JSX.Element {
  return <ChartSkeleton className="size-full" />;
}
