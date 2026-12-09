import type * as React from "react";
import { cn } from "@/lib/utils";

/**
 * A key cap. `outline`: the card's fill and hairline, for a cap with no fill behind it (a ghost
 * field), where the default tint would read as a stray character.
 */
export function Kbd({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"kbd"> & { variant?: "default" | "outline" }): React.ReactElement {
  return (
    <kbd
      className={cn(
        "pointer-events-none inline-flex h-5 min-w-5 select-none items-center justify-center gap-1 rounded-sm px-1 font-medium font-sans text-muted-foreground text-xs [&_svg:not([class*='size-'])]:size-3",
        variant === "outline" ? "bg-card inset-ring inset-ring-border" : "bg-surface-2",
        className,
      )}
      data-slot="kbd"
      {...props}
    />
  );
}
