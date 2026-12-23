import { arc } from "d3-shape";

interface ArcDatum {
  innerRadius: number;
  outerRadius: number;
  startAngle: number;
  endAngle: number;
  cornerRadius: number;
  padAngle: number;
}

const generator = arc<ArcDatum>()
  .innerRadius((d) => d.innerRadius)
  .outerRadius((d) => d.outerRadius)
  .startAngle((d) => d.startAngle)
  .endAngle((d) => d.endAngle)
  .cornerRadius((d) => d.cornerRadius)
  .padAngle((d) => d.padAngle);

export function arcPath(
  innerRadius: number,
  outerRadius: number,
  startAngle: number,
  endAngle: number,
  cornerRadius = 0,
  padAngle = 0,
): string {
  return (
    generator({
      innerRadius,
      outerRadius,
      startAngle,
      endAngle,
      cornerRadius,
      padAngle,
    }) || ""
  );
}
