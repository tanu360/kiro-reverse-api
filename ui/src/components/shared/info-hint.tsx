import { InfoIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { JSX, ReactNode } from "react";
import { useHeadingId } from "@/components/ui/heading-context";
import { Popover, PopoverPopup, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

const TRIGGER_CLASS = {
  label:
    "touch-hit inline-flex max-w-full cursor-pointer items-center gap-1 rounded-sm text-left align-baseline text-muted-foreground leading-[inherit] transition-colors hover:text-foreground focus-outline data-popup-open:text-foreground",
  link: "touch-hit inline-flex cursor-pointer items-baseline whitespace-nowrap rounded-sm align-baseline font-medium text-info-foreground focus-outline",
} as const;

export function InfoHint({
  children,
  hint,
  variant = "label",
  side = "top",
  className,
}: {
  children: ReactNode;
  hint: ReactNode;
  variant?: "label" | "link";
  side?: "top" | "bottom";
  className?: string;
}): JSX.Element {
  const link = variant === "link";
  const headingId = useHeadingId();
  return (
    <Popover>
      <PopoverTrigger
        aria-describedby={link ? headingId : undefined}
        className={cn(TRIGGER_CLASS[variant], className)}
        closeDelay={200}
        data-slot="info-hint"
        data-variant={variant}
        delay={200}
        openOnHover={!link}
      >
        {link ? (
          <span>{children}</span>
        ) : (
          <>
            <span className="line-clamp-2 text-pretty">{children}</span>
            <HugeiconsIcon aria-hidden="true" className="size-3.5 shrink-0" icon={InfoIcon} />
          </>
        )}
      </PopoverTrigger>
      {link ? (
        <PopoverPopup className="max-w-xs">{hint}</PopoverPopup>
      ) : (
        <PopoverPopup className="max-w-72" side={side} tooltipStyle>
          {hint}
        </PopoverPopup>
      )}
    </Popover>
  );
}
