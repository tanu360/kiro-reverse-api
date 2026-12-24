import {
  AlertCircleIcon,
  BatteryLowIcon,
  CircleCheckIcon,
  CircleMinusIcon,
  CircleSlashIcon,
  CircleXIcon,
  Clock01Icon,
  GiftIcon,
  HourglassIcon,
  KeyRoundIcon,
  PauseCircleIcon,
  UserIcon,
  WeightIcon,
  ZapIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { type ComponentType, type JSX, type ReactNode, useCallback } from "react";
import { AwsLogo, GithubLogo, GoogleLogo, MicrosoftLogo } from "@/components/shared/brand-logos";
import { RelativeTime, useMinuteClock } from "@/components/shared/relative-time";
import { TruncatedText } from "@/components/shared/truncated-text";
import { Badge, type BadgeProps, type BadgeTone } from "@/components/ui/badge";
import { Meter, MeterIndicator, MeterLabel, MeterTrack } from "@/components/ui/meter";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { serverDataText } from "@/lib/api/server-errors";
import type { Account } from "@/lib/api/types";
import { EMPTY, formatFraction } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { useDisplayEmail } from "@/lib/privacy";
import { cn } from "@/lib/utils";
import type { AccountStatus } from "@/routes/-search";
import { forecastHint, useAccountForecast } from "./account-forecast";
import {
  accountStatus,
  authKey,
  authLabel,
  bonusCreditsLeft,
  creditLimitReason,
  creditTone,
  formatCreditAmount,
  formatTokenExpiry,
  isApiKeyAccount,
  isHeld,
  overageEnabled,
  planLabel,
  tokenExpiry,
  trialExpiry,
  usagePercent,
} from "./account-model";
import { TagBadges } from "./account-tags";
import { useAllowOverUsage } from "./use-allow-over-usage";
import { useRoutingModeInUse } from "./use-routing-mode";

export const STATUS_PILL: Record<AccountStatus, { tone: BadgeTone; icon: IconSvgElement }> = {
  banned: { tone: "destructive", icon: CircleXIcon },
  suspended: { tone: "warning", icon: PauseCircleIcon },
  noToken: { tone: "destructive", icon: CircleMinusIcon },
  outOfCredits: { tone: "destructive", icon: AlertCircleIcon },
  creditLimit: { tone: "warning", icon: AlertCircleIcon },
  expired: { tone: "warning", icon: Clock01Icon },
  disabled: { tone: "neutral", icon: CircleSlashIcon },
  active: { tone: "success", icon: CircleCheckIcon },
};

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

export function StatusPill({
  account,
  plain = false,
  size,
}: {
  account: Account;
  plain?: boolean;
  size?: BadgeProps["size"];
}): JSX.Element {
  const { t, lang } = useT("accounts");
  useMinuteClock();
  const allowOverUsage = useAllowOverUsage();
  const status = accountStatus(account, nowSec(), allowOverUsage);
  const pill = STATUS_PILL[status];
  const held = status === "banned" || status === "suspended" || status === "disabled";
  let reason = "";
  if (!plain && held && isHeld(account)) reason = serverDataText(account.banReason, t);
  if (!plain && status === "creditLimit") reason = creditLimitReason(account, t, lang);
  const label = t(`health.${status}`);
  if (!reason) {
    return (
      <Badge data-status={status} icon={pill.icon} size={size} tone={pill.tone}>
        {label}
      </Badge>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Badge data-status={status} icon={pill.icon} size={size} tone={pill.tone} />}
      >
        {label}
      </TooltipTrigger>
      <TooltipPopup>{reason}</TooltipPopup>
    </Tooltip>
  );
}

export function useAccountName(): (account: Account) => { text: string; mono: boolean } {
  const displayEmail = useDisplayEmail();
  return useCallback(
    (account: Account) => ({
      text: displayEmail(account.email, account.id),
      mono: isApiKeyAccount(account) || !account.email,
    }),
    [displayEmail],
  );
}

function AccountName({ account }: { account: Account }): JSX.Element {
  const name = useAccountName()(account);
  return (
    <TruncatedText className={cn("font-medium", name.mono && "font-mono text-meta/3.5")}>
      {name.text}
    </TruncatedText>
  );
}

function Flag({
  icon: Icon,
  label,
  warning = false,
}: {
  icon: IconSvgElement;
  label: string;
  warning?: boolean;
}): JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className={cn(
              "inline-flex shrink-0",
              warning ? "text-warning-foreground" : "text-muted-foreground",
            )}
          />
        }
      >
        <HugeiconsIcon icon={Icon} aria-hidden="true" className="size-3.5" />
        <span className="sr-only">{label}</span>
      </TooltipTrigger>
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  );
}

function trialHint(account: Account, t: ReturnType<typeof useT>["t"]): string | undefined {
  const expiry = trialExpiry(account.trialExpiresAt, Date.now());
  if (expiry?.kind === "expired") return t("trialExpired");
  if (expiry?.kind === "today") return t("trialToday");
  if (expiry?.kind === "days") return t("trialDays", { count: expiry.days, days: expiry.days });
  return undefined;
}

function PriorityFlag({ priority, label }: { priority: number; label: string }): JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger render={<Badge size="sm" variant="outline" />}>
        <span aria-hidden="true">{priority}</span>
        <span className="sr-only">{label}</span>
      </TooltipTrigger>
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  );
}

export function AccountFlags({
  account,
  showPriority = false,
}: {
  account: Account;
  showPriority?: boolean;
}): JSX.Element | null {
  return showPriority ? (
    <RoutedAccountFlags account={account} />
  ) : (
    <FlagList account={account} priorityMode={false} />
  );
}

function RoutedAccountFlags({ account }: { account: Account }): JSX.Element | null {
  const priority = useRoutingModeInUse("priority", account);
  const weighted = useRoutingModeInUse("weighted", account);
  return <FlagList account={account} priorityMode={priority} showWeight={weighted} />;
}

function FlagList({
  account,
  priorityMode,
  showWeight = true,
}: {
  account: Account;
  priorityMode: boolean;
  showWeight?: boolean;
}): JSX.Element | null {
  const { t, lang } = useT("accounts");
  useMinuteClock();
  const runsOut = forecastHint(useAccountForecast(account.id), t, lang);
  const flags: ReactNode[] = [];
  if (priorityMode) {
    flags.push(
      <PriorityFlag
        key="priority"
        label={t("priorityShort", { priority: account.priority })}
        priority={account.priority}
      />,
    );
  }
  if (showWeight && account.weight >= 2) {
    flags.push(
      <Flag icon={WeightIcon} key="weight" label={t("weightShort", { weight: account.weight })} />,
    );
  }
  if (account.trialStatus === "ACTIVE" && account.trialUsageLimit > 0) {
    const hint = trialHint(account, t);
    flags.push(
      <Flag
        icon={HourglassIcon}
        key="trial"
        label={hint ? `${t("trial")} · ${hint}` : t("trial")}
      />,
    );
  }
  const bonusLeft = bonusCreditsLeft(account.bonuses, nowSec());
  if (bonusLeft > 0) {
    flags.push(
      <Flag
        icon={GiftIcon}
        key="bonus"
        label={t("bonusLeft", {
          count: bonusLeft,
          credits: formatCreditAmount(bonusLeft, lang),
        })}
      />,
    );
  }
  if (overageEnabled(account)) {
    flags.push(<Flag icon={ZapIcon} key="overage" label={t("overageOn")} />);
  }
  if (runsOut) {
    flags.push(<Flag icon={BatteryLowIcon} key="forecast" label={runsOut} warning />);
  }
  if (flags.length === 0) return null;
  return <span className="flex shrink-0 items-center gap-1.5">{flags}</span>;
}

export function accountMeta(
  account: Account,
  t: ReturnType<typeof useT>["t"],
  withAuth = true,
): string {
  return [account.nickname, planLabel(account, t), withAuth ? authLabel(account, t) : ""]
    .filter((part) => part && part !== EMPTY)
    .join(" · ");
}

const AUTH_LOGOS: Readonly<Partial<Record<string, ComponentType<{ className?: string }>>>> = {
  google: GoogleLogo,
  github: GithubLogo,
  builderId: AwsLogo,
  enterprise: AwsLogo,
  microsoft: MicrosoftLogo,
};

export function hasAuthIcon(account: Account): boolean {
  const key = authKey(account);
  return key === "apiKey" || key in AUTH_LOGOS;
}

export function authIconNamesMethod(account: Account): boolean {
  return hasAuthIcon(account) && AUTH_LOGOS[authKey(account)] !== AwsLogo;
}

export function AuthIcon({ account }: { account: Account }): JSX.Element | null {
  const { t } = useT("accounts");
  const key = authKey(account);
  const Logo = AUTH_LOGOS[key];
  let mark: JSX.Element;
  if (key === "apiKey") {
    mark = (
      <HugeiconsIcon
        aria-hidden="true"
        className="size-3.5 text-muted-foreground"
        icon={KeyRoundIcon}
      />
    );
  } else if (Logo) {
    mark = <Logo className={Logo === AwsLogo ? "-m-0.5 size-4.5" : "size-3.5"} />;
  } else {
    return null;
  }
  const label = authLabel(account, t);
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex shrink-0" />}>
        {mark}
        <span className="sr-only">{label}</span>
      </TooltipTrigger>
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  );
}

export function AuthAvatar({
  account,
  className,
}: {
  account: Account;
  className?: string;
}): JSX.Element {
  const key = authKey(account);
  const Logo = AUTH_LOGOS[key];
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-surface-2 text-muted-foreground",
        className,
      )}
      data-slot="auth-avatar"
    >
      {key === "apiKey" ? (
        <HugeiconsIcon className="size-5" icon={KeyRoundIcon} />
      ) : Logo ? (
        <Logo className={Logo === AwsLogo ? "size-6.5" : "size-5"} />
      ) : (
        <HugeiconsIcon className="size-5" icon={UserIcon} />
      )}
    </span>
  );
}

export function AccountIdentity({
  account,
  showTags = false,
  showPriority = false,
  className,
}: {
  account: Account;
  showTags?: boolean;
  showPriority?: boolean;
  className?: string;
}): JSX.Element {
  const { t } = useT("accounts");
  const meta = accountMeta(account, t, !authIconNamesMethod(account));
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <div className="flex min-w-0 items-center gap-2">
        <AccountName account={account} />
        <AuthIcon account={account} />
        <AccountFlags account={account} showPriority={showPriority} />
      </div>
      {showTags ? (
        <div className="flex min-w-0 items-center gap-2">
          <TruncatedText className="text-meta text-muted-foreground">{meta}</TruncatedText>
          <TagBadges max={2} tags={account.tags} />
        </div>
      ) : (
        <TruncatedText className="text-meta text-muted-foreground">{meta}</TruncatedText>
      )}
    </div>
  );
}

export function UsageMeter({
  account,
  labelled = false,
  className,
}: {
  account: Account;
  labelled?: boolean;
  className?: string;
}): JSX.Element {
  const { t } = useT("accounts");
  const hasPlan = account.usageLimit > 0;
  const hasTrial = account.trialUsageLimit > 0;
  if (!hasPlan && !hasTrial) return <span className="text-muted-foreground">{EMPTY}</span>;
  return (
    <CreditMeter
      className={className}
      current={hasPlan ? account.usageCurrent : account.trialUsageCurrent}
      hideLabel={hasPlan && !labelled}
      label={hasPlan ? t("planCredits") : t("trialCredits")}
      labelled={labelled}
      limit={hasPlan ? account.usageLimit : account.trialUsageLimit}
      pct={usagePercent(hasPlan ? account.usagePercent : account.trialUsagePercent)}
    />
  );
}

export function CreditMeter({
  label,
  current,
  limit,
  pct,
  labelled = false,
  hideLabel = false,
  className,
}: {
  label: string;
  current: number;
  limit: number;
  pct: number;
  labelled?: boolean;
  hideLabel?: boolean;
  className?: string;
}): JSX.Element {
  const { lang } = useT("accounts");
  return (
    <Meter className={cn("w-full min-w-32 gap-1.5", className)} max={100} min={0} value={pct}>
      <div
        className={cn(
          "flex items-baseline justify-between gap-2 leading-none",
          labelled ? "text-sm" : "text-meta",
        )}
      >
        <span className={cn("flex min-w-0 items-baseline", labelled ? "gap-2" : "gap-1.5")}>
          <MeterLabel
            className={cn(
              "shrink-0 font-normal text-muted-foreground",
              labelled ? "text-sm" : "text-meta",
              hideLabel && "sr-only",
            )}
          >
            {label}
          </MeterLabel>
          <span className="truncate tabular-nums">
            <span className="font-semibold">{formatCreditAmount(current, lang)}</span>
            <span className="text-muted-foreground"> / {formatCreditAmount(limit, lang)}</span>
          </span>
        </span>
        <span className="shrink-0 text-muted-foreground tabular-nums">
          {formatFraction(pct / 100, 0, lang)}
        </span>
      </div>
      <MeterTrack>
        <MeterIndicator tone={creditTone(pct)} />
      </MeterTrack>
    </Meter>
  );
}

export function TokenExpiryText({ account }: { account: Account }): JSX.Element {
  const { t, lang } = useT("accounts");
  useMinuteClock();
  const expiry = tokenExpiry(account.expiresAt, nowSec());
  return (
    <span className="text-muted-foreground tabular-nums">{formatTokenExpiry(expiry, t, lang)}</span>
  );
}

export function LastUsedText({
  account,
  style,
}: {
  account: Account;
  style?: "long" | "narrow";
}): JSX.Element {
  return <RelativeTime style={style} value={account.lastUsed} />;
}
