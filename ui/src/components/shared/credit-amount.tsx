import type { JSX } from "react";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { formatCredits, formatCreditsExact, roundsToZero } from "@/lib/format";
import { useT } from "@/lib/i18n";

export function CreditAmount({
  value,
  digits = 2,
  format,
}: {
  value: number;
  digits?: number;
  format?: (value: number) => string;
}): JSX.Element {
  const { lang } = useT();
  const text = format ? format(value) : formatCredits(value, digits, lang);
  if (!roundsToZero(value, digits)) return <span className="tabular-nums">{text}</span>;
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="tabular-nums" />}>{text}</TooltipTrigger>
      <TooltipPopup>{formatCreditsExact(value, lang)}</TooltipPopup>
    </Tooltip>
  );
}
