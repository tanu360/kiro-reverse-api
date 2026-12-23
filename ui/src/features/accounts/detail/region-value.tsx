import type { JSX } from "react";

export function RegionValue({ region, note }: { region: string; note?: string }): JSX.Element {
  if (!note) return <>{region}</>;
  return (
    <span className="flex flex-wrap items-baseline gap-x-2">
      <span>{region}</span>
      <span className="text-muted-foreground text-xs">{note}</span>
    </span>
  );
}
