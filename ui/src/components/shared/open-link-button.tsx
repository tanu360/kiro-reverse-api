import { ExternalLinkIcon } from "@hugeicons/core-free-icons";
import type { JSX } from "react";
import { AnimatedIcon } from "@/components/shared/animated-icon";
import { ExternalLink } from "@/components/shared/external-link";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";

export function OpenLinkButton({
  href,
  label,
  variant = "ghost",
  size = "icon",
  className,
}: {
  href: string;
  label: string;
  variant?: "ghost" | "quiet" | "outline" | "secondary";
  size?: "icon" | "icon-sm" | "icon-xs";
  className?: string;
}): JSX.Element {
  const button = (
    <Button
      aria-label={label}
      className={className}
      render={<ExternalLink href={href} />}
      size={size}
      variant={variant}
    >
      <AnimatedIcon icon={ExternalLinkIcon} aria-hidden="true" />
    </Button>
  );
  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  );
}
