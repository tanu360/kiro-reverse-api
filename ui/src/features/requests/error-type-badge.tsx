import { InfoIcon, OctagonXIcon, TriangleAlertIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import type { JSX } from "react";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { type ErrorTone, errorTypeTone, isKnownErrorType } from "./request-model";

const TONE = {
  muted: { icon: InfoIcon, className: "text-muted-foreground" },
  warning: { icon: TriangleAlertIcon, className: "text-warning" },
  destructive: { icon: OctagonXIcon, className: "text-destructive" },
} as const satisfies Record<ErrorTone, { icon: IconSvgElement; className: string }>;

export function ErrorTypeLabel({
  type,
  className,
}: {
  type?: string;
  className?: string;
}): JSX.Element | null {
  const { t } = useT("requests");
  if (!type) return null;
  const label = isKnownErrorType(type) ? t(`errorType.${type}`) : type;
  const tone = errorTypeTone(type);
  return (
    <span
      className={cn("inline-flex min-w-0 max-w-full items-center gap-1.5", className)}
      data-slot="error-type"
      data-tone={tone}
    >
      <HugeiconsIcon
        aria-hidden="true"
        className={cn("size-3.5 shrink-0", TONE[tone].className)}
        icon={TONE[tone].icon}
      />
      <span className="min-w-0 truncate">{label}</span>
    </span>
  );
}
