import { Infinity01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { JSX } from "react";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function UnlimitedMark({ className }: { className?: string }): JSX.Element {
  const { t } = useT();
  const label = t("unlimited");
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className={cn("relative inline-block h-[1cap] w-3.5 align-baseline", className)}
            data-slot="unlimited"
          />
        }
      >
        <HugeiconsIcon
          aria-hidden="true"
          className="absolute inset-s-0 top-1/2 size-3.5 -translate-y-1/2"
          icon={Infinity01Icon}
          strokeWidth={2}
        />
        <span className="sr-only">{label}</span>
      </TooltipTrigger>
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  );
}
