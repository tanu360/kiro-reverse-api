import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import type { ComponentProps, JSX, ReactNode } from "react";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button, ICON_BUTTON_PULL } from "@/components/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const NOTICE_LINE_CLASS =
  "max-sm:has-[>svg]:has-data-[slot=alert-action]:grid-cols-[var(--alert-icon)_1fr_auto] sm:has-data-[slot=alert-action]:py-2";

const NOTICE_ACTIONS_CLASS =
  "-my-1 gap-0 self-start max-sm:col-start-3 max-sm:row-start-1 max-sm:-mt-1 sm:-my-1.5 sm:pointer-coarse:-my-2";

export function NoticeLine({
  icon,
  actions,
  children,
  className,
  ...props
}: ComponentProps<typeof Alert> & {
  icon: IconSvgElement;
  actions?: ReactNode;
}): JSX.Element {
  return (
    <Alert className={cn(NOTICE_LINE_CLASS, className)} {...props}>
      <HugeiconsIcon icon={icon} aria-hidden="true" />
      <AlertDescription className="wrap-break-word">{children}</AlertDescription>
      {actions ? (
        <AlertAction className={cn(NOTICE_ACTIONS_CLASS, ICON_BUTTON_PULL["icon-sm"].end)}>
          {actions}
        </AlertAction>
      ) : null}
    </Alert>
  );
}

export function NoticeIconButton({
  icon,
  label,
  onClick,
}: {
  icon: IconSvgElement;
  label: string;
  onClick: () => void;
}): JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Button aria-label={label} onClick={onClick} size="icon-sm" variant="tone-quiet" />}
      >
        <HugeiconsIcon icon={icon} aria-hidden="true" />
      </TooltipTrigger>
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  );
}
