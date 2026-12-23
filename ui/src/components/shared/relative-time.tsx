import { type JSX, useSyncExternalStore } from "react";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { EMPTY, formatDateTime, formatRelativeTime } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const TICK_MS = 60_000;

let nowMs = Date.now();
let timer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (timer === null) {
    nowMs = Date.now();
    timer = setInterval(() => {
      nowMs = Date.now();
      for (const notify of listeners) notify();
    }, TICK_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
}

function getNow(): number {
  return nowMs;
}

export function useMinuteClock(): number {
  return useSyncExternalStore(subscribe, getNow, getNow);
}

export function RelativeTime({
  value,
  style = "long",
  className,
}: {
  value: number | null | undefined;
  style?: "long" | "narrow";
  className?: string;
}): JSX.Element {
  const { lang } = useT();
  useMinuteClock();
  if (!value) return <span className={cn("text-muted-foreground", className)}>{EMPTY}</span>;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <time
            className={cn("whitespace-nowrap tabular-nums", className)}
            dateTime={new Date(value * 1000).toISOString()}
          />
        }
      >
        {formatRelativeTime(value, lang, Date.now(), style)}
      </TooltipTrigger>
      <TooltipPopup>{formatDateTime(value, lang)}</TooltipPopup>
    </Tooltip>
  );
}
