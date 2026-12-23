import { CheckIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type * as React from "react";
import { cn } from "@/lib/utils";

export const POPUP_ROW_CLASS =
  "flex min-h-8 cursor-default select-none items-center gap-2.5 rounded-md px-2 text-foreground text-sm outline-none data-disabled:pointer-events-none data-highlighted:bg-accent data-checked:text-info-foreground data-selected:text-info-foreground data-disabled:opacity-64 pointer-coarse:min-h-9 sm:pointer-coarse:min-h-10 [&_svg:not([class*='size-'])]:size-4 icon-slot";

export const POPUP_CHECK_ROW_CLASS = "pe-2.5";

export const POPUP_INDICATOR_CLASS = "ms-auto ps-3";

export const POPUP_GROUP_LABEL_CLASS = "px-2 pt-2 pb-1 font-medium text-muted-foreground text-xs";

export const POPUP_SEPARATOR_CLASS = "-mx-1 my-1 h-px bg-popup-border";

export const POPUP_ROW_META_CLASS = "ms-auto ps-4 text-muted-foreground text-xs";

export function CheckedDot({ className }: { className?: string }): React.ReactElement {
  return (
    <span
      className={cn(
        "grid size-4.5 place-items-center rounded-full bg-primary text-primary-foreground",
        className,
      )}
      data-slot="checked-dot"
    >
      <HugeiconsIcon icon={CheckIcon} aria-hidden="true" className="size-3" strokeWidth={3} />
    </span>
  );
}
