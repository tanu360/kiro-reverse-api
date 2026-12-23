import { AlertCircleIcon, CheckIcon, Copy01Icon } from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { type JSX, useEffect, useRef, useState } from "react";
import { AnimatedIcon } from "@/components/shared/animated-icon";
import { Button } from "@/components/ui/button";
import { useCompactActions } from "@/components/ui/compact-actions";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { announce } from "@/lib/announce";
import { copyText } from "@/lib/clipboard";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const COPIED_MS = 2000;

function copyReadOut(): boolean {
  // Android 13+ shows its own copy overlay; no media query reports it.
  if (typeof navigator !== "undefined" && /\bAndroid\b/i.test(navigator.userAgent)) return false;
  if (typeof window === "undefined" || !window.matchMedia) return true;
  return !window.matchMedia("(max-width: 39.99rem) and (pointer: coarse)").matches;
}

export function CopyButton({
  value,
  label,
  variant,
  size = "icon",
  showLabel = false,
  icon = Copy01Icon,
  copiedMessage,
  className,
}: {
  value: string | (() => Promise<string>);
  label: string;
  copiedMessage?: string;
  variant?: "ghost" | "quiet" | "outline" | "secondary" | "tone-quiet";
  size?: "icon" | "icon-sm" | "icon-xs" | "sm";
  showLabel?: boolean;
  icon?: IconSvgElement;
  className?: string;
}): JSX.Element {
  const { t } = useT();
  const [result, setResult] = useState<"copied" | "failed" | null>(null);
  const copied = result === "copied";
  const failed = result === "failed";
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const onClick = async () => {
    // A lazy value is passed as a promise so Safari keeps user activation for the write.
    const ok = await copyText(typeof value === "function" ? value() : value);
    if (!ok) announce(t("copy.failed"), { assertive: true });
    else if (copyReadOut()) announce(copiedMessage ?? t("copy.copiedToClipboard"));
    setResult(ok ? "copied" : "failed");
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setResult(null);
      timerRef.current = null;
    }, COPIED_MS);
  };

  const compact = useCompactActions();
  const iconOnly = !showLabel || compact;
  const Icon = copied ? CheckIcon : failed ? AlertCircleIcon : icon;
  const said = copied ? t("copy.copied") : failed ? t("copy.failed") : label;
  const button = (
    <Button
      aria-label={iconOnly ? label : undefined}
      className={className}
      data-copied={copied ? "" : undefined}
      data-copy-failed={failed ? "" : undefined}
      onClick={onClick}
      size={showLabel ? (iconOnly ? "icon-sm" : "sm") : size === "sm" ? "icon" : size}
      variant={variant ?? (showLabel ? "secondary" : "ghost")}
    >
      <AnimatedIcon
        icon={Icon}
        aria-hidden="true"
        className={cn(copied && "text-success-foreground", failed && "text-destructive-foreground")}
        playOnSwap={copied || failed}
      />
      {iconOnly ? null : <span>{said}</span>}
    </Button>
  );

  if (!iconOnly) return button;
  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipPopup>{said}</TooltipPopup>
    </Tooltip>
  );
}
