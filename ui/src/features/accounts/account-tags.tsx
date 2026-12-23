import type { JSX } from "react";
import { TruncatedText } from "@/components/shared/truncated-text";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { formatItems, formatNumber } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { useMaskText } from "@/lib/privacy";
import { cn } from "@/lib/utils";

export function TagBadges({
  tags,
  max,
  wrap = false,
}: {
  tags: readonly string[] | undefined;
  max: number;
  wrap?: boolean;
}): JSX.Element | null {
  const { t, lang } = useT("accounts");
  const mask = useMaskText();
  if (!tags || tags.length === 0) return null;
  const shown = tags.slice(0, max);
  const rest = tags.slice(max).map((tag) => mask(tag));
  return (
    <span
      className={cn(
        "flex min-w-0 shrink items-center gap-1",
        wrap ? "flex-wrap" : "overflow-hidden",
      )}
      data-slot="account-tags"
    >
      {shown.map((tag) => (
        <Badge
          className={wrap ? "max-w-full" : "min-w-0 shrink"}
          key={tag}
          size="sm"
          tone="neutral"
        >
          <TruncatedText className={cn(!wrap && "max-w-24")}>{mask(tag)}</TruncatedText>
        </Badge>
      ))}
      {rest.length > 0 ? (
        <Tooltip>
          <TooltipTrigger render={<Badge size="sm" tone="neutral" />}>
            <span aria-hidden="true">+{formatNumber(rest.length, lang)}</span>
            <span className="sr-only">
              {t("metadata.moreTagsLabel", { count: rest.length, tags: formatItems(rest, lang) })}
            </span>
          </TooltipTrigger>
          <TooltipPopup>{formatItems(rest, lang)}</TooltipPopup>
        </Tooltip>
      ) : null}
    </span>
  );
}
