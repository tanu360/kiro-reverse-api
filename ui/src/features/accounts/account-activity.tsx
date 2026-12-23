import { Time04Icon } from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import type { JSX, MouseEvent } from "react";
import { useMinuteClock } from "@/components/shared/relative-time";
import { StatStrip } from "@/components/shared/stat-strip";
import { UnlimitedMark } from "@/components/shared/unlimited-mark";
import { BadgeIcon, type BadgeProps, badgeVariants } from "@/components/ui/badge";
import { Popover, PopoverPopup, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { type AccountActivityView, useAccountActivity } from "@/lib/api/account-activity";
import type { Account } from "@/lib/api/types";
import { EMPTY, formatDuration, formatNumber } from "@/lib/format";
import { type Lang, type TFunction, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { StatusPill } from "./account-cells";
import { accountStatus } from "./account-model";
import { useAllowOverUsage } from "./use-allow-over-usage";

function atLimitHint(activity: AccountActivityView, t: TFunction, lang: Lang): string {
  return t("live.atLimitHint", {
    count: activity.rpmLimit,
    limit: formatNumber(activity.rpmLimit, lang),
  });
}

function cooldownHint(activity: AccountActivityView, t: TFunction, lang: Lang): string {
  return t("live.coolingDownHint", { time: formatDuration(activity.cooldownSeconds, lang) });
}

function skipReason(activity: AccountActivityView): "cooling" | "limit" | null {
  if (activity.cooldownSeconds > 0) return "cooling";
  return activity.atLimit ? "limit" : null;
}

function activitySentence(activity: AccountActivityView, t: TFunction, lang: Lang): string {
  const numbers = t("live.description", {
    count: activity.rpm,
    rpm: formatNumber(activity.rpm, lang),
    today: formatNumber(activity.today, lang),
  });
  const reason = skipReason(activity);
  if (reason === null) return numbers;
  const first =
    reason === "cooling" ? cooldownHint(activity, t, lang) : atLimitHint(activity, t, lang);
  return t("common:text.joinSentences", { first, second: numbers });
}

// Stop propagation so the hint does not also open the account sheet under it.
const keepToHint = (event: MouseEvent) => {
  event.stopPropagation();
};

function SkipHint({
  label,
  hint,
  badge = false,
  icon,
  size = "sm",
}: {
  label: string;
  hint: string;
  badge?: boolean;
  icon?: IconSvgElement;
  size?: BadgeProps["size"];
}): JSX.Element {
  return (
    <Popover>
      <PopoverTrigger
        className={
          badge
            ? cn(badgeVariants({ size, tone: "warning" }), "relative z-1 cursor-pointer")
            : "touch-hit relative z-1 cursor-pointer rounded-sm text-warning-foreground focus-outline"
        }
        closeDelay={100}
        delay={200}
        onClick={keepToHint}
        openOnHover
        render={<button type="button" />}
      >
        {badge && icon ? <BadgeIcon icon={icon} /> : null}
        {label}
        {badge ? <span className="sr-only">{hint}</span> : null}
      </PopoverTrigger>
      <PopoverPopup className="max-w-72" tooltipStyle>
        {hint}
      </PopoverPopup>
    </Popover>
  );
}

export function LiveStatusPill({
  account,
  plain,
  size,
}: {
  account: Account;
  plain?: boolean;
  size?: BadgeProps["size"];
}): JSX.Element {
  const { t, lang } = useT("accounts");
  const activity = useAccountActivity(account.id).data;
  const allowOverUsage = useAllowOverUsage();
  const now = useMinuteClock() / 1000;
  const active = accountStatus(account, now, allowOverUsage) === "active";
  if (activity && activity.cooldownSeconds > 0 && active) {
    return (
      <SkipHint
        badge
        hint={cooldownHint(activity, t, lang)}
        icon={Time04Icon}
        label={t("live.coolingDown")}
        size={size}
      />
    );
  }
  return <StatusPill account={account} plain={plain} size={size} />;
}

export function AccountActivityLine({
  accountId,
  className,
}: {
  accountId: string;
  className?: string;
}): JSX.Element | null {
  const { t, lang } = useT("accounts");
  const query = useAccountActivity(accountId);
  const line = cn(
    "flex min-w-0 items-center text-meta text-muted-foreground tabular-nums",
    className,
  );
  const activity = query.data;
  if (!activity) {
    if (query.isError) return null;
    return (
      <span className={line} data-slot="account-activity">
        {EMPTY}
      </span>
    );
  }
  const today = t("live.todayShort", { today: formatNumber(activity.today, lang) });
  const sentence = activitySentence(activity, t, lang);
  const reason = skipReason(activity);
  if (!reason && activity.rpm === 0 && activity.today === 0) {
    return (
      <span aria-hidden="true" className={line} data-idle="" data-slot="account-activity">
        {"\u00a0"}
      </span>
    );
  }
  if (reason === "limit") {
    return (
      <span className={line} data-at-limit="" data-slot="account-activity">
        <span className="min-w-0 truncate">
          <SkipHint hint={atLimitHint(activity, t, lang)} label={t("live.atLimit")} />
          <span aria-hidden="true">
            {" · "}
            {today}
          </span>
        </span>
        <span className="sr-only">{sentence}</span>
      </span>
    );
  }
  const cooling = reason === "cooling";
  return (
    <Tooltip>
      <TooltipTrigger render={<span className={line} data-cooling={cooling ? "" : undefined} />}>
        <span
          aria-hidden="true"
          className={cooling ? "min-w-0 whitespace-normal" : "truncate"}
          data-slot="account-activity"
        >
          {cooling ? (
            <span className="whitespace-nowrap text-warning-foreground">
              {t("live.cooldownLeft", { time: formatDuration(activity.cooldownSeconds, lang) })}
            </span>
          ) : (
            t("live.rpmShort", { rpm: formatNumber(activity.rpm, lang) })
          )}
          {" · "}
          {cooling ? <span className="whitespace-nowrap">{today}</span> : today}
        </span>
        <span className="sr-only">{sentence}</span>
      </TooltipTrigger>
      <TooltipPopup>{sentence}</TooltipPopup>
    </Tooltip>
  );
}

export function LiveActivityStrip({
  accountId,
  className,
}: {
  accountId: string;
  className?: string;
}): JSX.Element | null {
  const { t, lang } = useT("accounts");
  const query = useAccountActivity(accountId);
  const activity = query.data;
  if (!activity && query.isError) return null;
  let rpm: JSX.Element | string = EMPTY;
  if (activity) {
    const value =
      activity.rpmLimit > 0 ? (
        t("live.rpmOfLimit", {
          rpm: formatNumber(activity.rpm, lang),
          limit: formatNumber(activity.rpmLimit, lang),
        })
      ) : (
        <span>
          {formatNumber(activity.rpm, lang)} / <UnlimitedMark />
        </span>
      );
    const reason = skipReason(activity);
    rpm = reason ? (
      <span className="inline-flex flex-wrap items-center gap-2">
        {value}
        {reason === "cooling" ? (
          <SkipHint badge hint={cooldownHint(activity, t, lang)} label={t("live.coolingDown")} />
        ) : (
          <SkipHint badge hint={atLimitHint(activity, t, lang)} label={t("live.atLimit")} />
        )}
      </span>
    ) : (
      value
    );
  }
  return (
    <StatStrip
      className={className}
      items={[
        { label: t("live.today"), value: activity ? formatNumber(activity.today, lang) : EMPTY },
        { label: t("live.rpm"), value: rpm },
      ]}
    />
  );
}
