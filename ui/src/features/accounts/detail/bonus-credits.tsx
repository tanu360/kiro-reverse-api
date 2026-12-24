import type { JSX } from "react";
import { useMinuteClock } from "@/components/shared/relative-time";
import type { AccountBonus } from "@/lib/api/types";
import { formatDate, formatRelativeTime } from "@/lib/format";
import { type Lang, type TFunction, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { CreditMeter } from "../account-cells";
import { isBonusActive, usagePercent } from "../account-model";

const FIRST_UPGRADE_TRIAL = "FIRST_UPGRADE_TRIAL";

export function BonusCredits({
  bonuses,
  className,
}: {
  bonuses: readonly AccountBonus[];
  className?: string;
}): JSX.Element | null {
  const { t, lang } = useT("accounts");
  const nowMs = useMinuteClock();
  if (bonuses.length === 0) return null;
  return (
    <div className={cn("px-4 py-3.5", className)}>
      <h3 className="text-meta text-muted-foreground">{t("detail.bonusCredits")}</h3>
      <ul className="mt-3 flex flex-col gap-4">
        {bonuses.map((bonus) => (
          <li key={bonus.code}>
            <CreditMeter
              current={bonus.usageCurrent}
              label={bonusName(bonus, t)}
              labelled
              limit={bonus.usageLimit}
              pct={usagePercent(bonus.usageLimit > 0 ? bonus.usageCurrent / bonus.usageLimit : 0)}
            />
            <BonusExpiry bonus={bonus} lang={lang} nowMs={nowMs} t={t} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function bonusName(bonus: AccountBonus, t: TFunction): string {
  if (bonus.type === FIRST_UPGRADE_TRIAL) return t("trialCredits");
  return bonus.name || bonus.code;
}

function BonusExpiry({
  bonus,
  lang,
  nowMs,
  t,
}: {
  bonus: AccountBonus;
  lang: Lang;
  nowMs: number;
  t: TFunction;
}): JSX.Element | null {
  const relative = formatRelativeTime(bonus.expiresAt, lang, nowMs);
  let text: string;
  if (bonus.expiresAt > 0 && bonus.expiresAt * 1000 <= nowMs) {
    text = t("detail.bonusExpired", { relative });
  } else if (!isBonusActive(bonus, nowMs / 1000)) {
    text = t("detail.bonusInactive");
  } else if (bonus.expiresAt > 0) {
    text = t("detail.bonusExpires", { date: formatDate(bonus.expiresAt, lang), relative });
  } else {
    return null;
  }
  return <p className="mt-2 text-meta text-muted-foreground">{text}</p>;
}
