import { ArrowRight02Icon, DatabaseAddIcon, DatabaseIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { JSX } from "react";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { EMPTY, formatCompact, formatNumber } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function TokenCell({
  inTokens,
  outTokens,
  cacheReadTokens = 0,
  cacheWriteTokens = 0,
  muteZero = false,
  detailClassName,
}: {
  inTokens: number;
  outTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  muteZero?: boolean;
  detailClassName?: string;
}): JSX.Element {
  const { t, lang } = useT();
  const total = inTokens + outTokens;
  const hasCache = cacheReadTokens > 0 || cacheWriteTokens > 0;

  if (muteZero && total === 0 && !hasCache) {
    return <span className={cn("text-muted-foreground", detailClassName)}>{EMPTY}</span>;
  }

  const rows: [string, number][] = [
    [t("tokens.in"), inTokens],
    [t("tokens.out"), outTokens],
  ];
  if (hasCache) {
    rows.push([t("tokens.cacheRead"), cacheReadTokens], [t("tokens.cacheWrite"), cacheWriteTokens]);
  }
  rows.push([t("tokens.total"), total]);

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className={cn(
              "inline-flex min-w-0 max-w-full flex-col items-start gap-1 text-left tabular-nums",
              detailClassName,
            )}
          />
        }
      >
        <span className="font-medium">{total === 0 ? "0" : formatCompact(total, lang)}</span>
        <span className="flex min-w-0 max-w-full items-center gap-1 whitespace-nowrap text-meta text-muted-foreground leading-none">
          <span className="sr-only">{t("tokens.in")}</span>
          <span>{formatCompact(inTokens, lang)}</span>
          <HugeiconsIcon
            aria-hidden="true"
            className="size-3 shrink-0 text-muted-foreground/70"
            icon={ArrowRight02Icon}
          />
          <span className="sr-only">{t("tokens.out")}</span>
          <span>{formatCompact(outTokens, lang)}</span>
          {hasCache ? (
            <span className="ms-1.5 flex min-w-0 items-center gap-1">
              <span className="sr-only">
                {cacheReadTokens > 0
                  ? t("tokens.cached", { n: formatCompact(cacheReadTokens, lang) })
                  : t("tokens.toCache", { n: formatCompact(cacheWriteTokens, lang) })}
              </span>
              <HugeiconsIcon
                aria-hidden="true"
                className="size-3 shrink-0 text-muted-foreground/70"
                icon={cacheReadTokens > 0 ? DatabaseIcon : DatabaseAddIcon}
              />
              <span aria-hidden="true" className="min-w-0 truncate">
                {formatCompact(cacheReadTokens > 0 ? cacheReadTokens : cacheWriteTokens, lang)}
              </span>
            </span>
          ) : null}
        </span>
      </TooltipTrigger>
      <TooltipPopup>
        <dl className="grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5 py-0.5">
          {rows.map(([label, value]) => (
            <div className="contents" key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-right tabular-nums">{formatNumber(value, lang)}</dd>
            </div>
          ))}
        </dl>
      </TooltipPopup>
    </Tooltip>
  );
}
