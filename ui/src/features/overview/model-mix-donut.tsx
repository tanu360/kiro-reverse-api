import { type JSX, useMemo } from "react";
import {
  chartCenterLabelClassName,
  chartCenterValueClassName,
} from "@/components/charts/chart-center-typography";
import { ChartStatFlow } from "@/components/charts/chart-stat-flow";
import { PieCenter } from "@/components/charts/pie-center";
import { PieChart } from "@/components/charts/pie-chart";
import { PieSlice } from "@/components/charts/pie-slice";

export interface RingSlice {
  label: string;
  value: number;
  maxValue: number;
  color: string;
}

const SHARE_FORMAT = { style: "percent", maximumFractionDigits: 1 } as const;

export default function ModelMixDonut({
  slices,
  centerLabel,
  shareLabel,
  fractionDigits,
  reducedMotion,
  hoveredIndex,
  onHoverChange,
  innerRadius = 0.78,
}: {
  slices: RingSlice[];
  centerLabel: string;
  shareLabel: string;
  fractionDigits: number;
  reducedMotion: boolean;
  hoveredIndex: number | null;
  onHoverChange: (index: number | null) => void;
  innerRadius?: number;
}): JSX.Element {
  const data = useMemo(() => {
    const seen = new Map<string, number>();
    return slices.map((slice) => {
      const count = (seen.get(slice.label) ?? 0) + 1;
      seen.set(slice.label, count);
      const key = count === 1 ? slice.label : `${slice.label}#${String(count)}`;
      return { label: slice.label, value: slice.value, color: slice.color, key };
    });
  }, [slices]);
  const total = useMemo(() => slices.reduce((sum, slice) => sum + slice.value, 0), [slices]);
  return (
    <PieChart
      className="mx-auto max-w-56"
      cornerRadius={4}
      data={data}
      hoveredIndex={hoveredIndex}
      hoverOffset={6}
      innerRadius={innerRadius}
      onHoverChange={onHoverChange}
      padAngle={0.03}
    >
      {data.map((slice, index) => (
        <PieSlice animate={!reducedMotion} hoverEffect="translate" index={index} key={slice.key} />
      ))}
      <PieCenter
        defaultLabel={centerLabel}
        formatOptions={{ notation: "compact", maximumFractionDigits: fractionDigits }}
      >
        {({ value, isHovered }) => (
          <div className="flex flex-col items-center gap-0.5 text-center">
            {isHovered ? (
              <ChartStatFlow
                formatOptions={SHARE_FORMAT}
                label={shareLabel}
                labelClassName={chartCenterLabelClassName}
                value={total > 0 ? value / total : 0}
                valueClassName={chartCenterValueClassName}
              />
            ) : (
              <ChartStatFlow
                formatOptions={{ notation: "compact", maximumFractionDigits: fractionDigits }}
                label={centerLabel}
                labelClassName={chartCenterLabelClassName}
                value={value}
                valueClassName={chartCenterValueClassName}
              />
            )}
          </div>
        )}
      </PieCenter>
    </PieChart>
  );
}
