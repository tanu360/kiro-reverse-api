import { type JSX, useRef, useState } from "react";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export function TruncatedText({
  children,
  className,
}: {
  children: string;
  className?: string;
}): JSX.Element {
  const ref = useRef<HTMLSpanElement | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <Tooltip
      onOpenChange={(next) => {
        const element = ref.current;
        setOpen(next && element !== null && element.scrollWidth > element.clientWidth);
      }}
      open={open}
    >
      <TooltipTrigger
        render={<span className={cn("block min-w-0 truncate", className)} ref={ref} />}
      >
        {children}
      </TooltipTrigger>
      <TooltipPopup>{children}</TooltipPopup>
    </Tooltip>
  );
}
