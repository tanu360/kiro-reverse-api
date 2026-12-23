import {
  ArchiveIcon,
  CircleCheckIcon,
  Coins01Icon,
  GitMergeIcon,
  UserCheck01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQueryClient } from "@tanstack/react-query";
import { type JSX, useRef, useState } from "react";
import { ActionError } from "@/components/shared/action-error";
import { ChoiceCard } from "@/components/shared/choice-card";
import { ResponsiveDialog } from "@/components/shared/responsive-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Radio, RadioGroup } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { announce } from "@/lib/announce";
import { type DuplicateAccount, type DuplicateGroup, mergeDuplicates } from "@/lib/api/duplicates";
import { queryKeys } from "@/lib/api/query-keys";
import { formatList, formatNumber, formatRelativeTime } from "@/lib/format";
import { type Lang, type TFunction, useT } from "@/lib/i18n";
import { useDisplayEmail } from "@/lib/privacy";
import { cn } from "@/lib/utils";
import { STATUS_PILL } from "./account-cells";
import { authLabel, isApiKeyAccount, isBanned, isHeld, isSuspended } from "./account-model";

function groupKey(group: DuplicateGroup): string {
  return group.accounts.map((account) => account.id).join(",");
}

export function unusableStatus(
  account: DuplicateAccount,
): "banned" | "suspended" | "disabled" | "noToken" | null {
  if (account.healthy) return null;
  if (isBanned(account)) return isSuspended(account) ? "suspended" : "banned";
  if (!account.enabled || account.silent || isHeld(account)) return "disabled";
  return "noToken";
}

function matchLine(group: DuplicateGroup, t: TFunction, lang: Lang): string {
  const reasons = formatList(
    group.reasons.map((reason) => t(`duplicates.reason.${reason}`)),
    lang,
  );
  return t("duplicates.matchedBy", { reasons });
}

const POINTS = [
  { icon: Coins01Icon, key: "duplicates.pointCredits" },
  { icon: UserCheck01Icon, key: "duplicates.pointChoose" },
  { icon: GitMergeIcon, key: "duplicates.pointMerge" },
  { icon: ArchiveIcon, key: "duplicates.pointBackup" },
] as const;

function MergePoints(): JSX.Element {
  const { t } = useT("accounts");
  return (
    <ul className="flex flex-col gap-2 text-sm/normal">
      {POINTS.map((point) => (
        <li className="flex gap-2.5" key={point.key}>
          <HugeiconsIcon
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            icon={point.icon}
          />
          <span className="min-w-0 text-pretty">{t(point.key)}</span>
        </li>
      ))}
    </ul>
  );
}

function DuplicateChoice({
  account,
  suggested,
}: {
  account: DuplicateAccount;
  suggested: boolean;
}): JSX.Element {
  const { t, lang } = useT("accounts");
  const displayEmail = useDisplayEmail();
  const mono = isApiKeyAccount(account) || !account.email;
  const unusable = unusableStatus(account);
  const meta = [account.nickname, authLabel(account, t), account.region]
    .filter(Boolean)
    .join(" · ");
  const activity = [
    account.lastRefresh > 0
      ? t("duplicates.refreshed", { time: formatRelativeTime(account.lastRefresh, lang) })
      : "",
    t("duplicates.requests", {
      count: account.requestCount,
      n: formatNumber(account.requestCount, lang),
    }),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <ChoiceCard
      control={(id) => <Radio id={id} value={account.id} />}
      description={meta}
      title={
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <span className={cn("min-w-0 wrap-anywhere", mono && "font-mono text-meta")}>
            {displayEmail(account.email, account.id)}
          </span>
          {suggested ? (
            <Badge icon={CircleCheckIcon} size="sm" tone="success">
              {t("duplicates.suggested")}
            </Badge>
          ) : null}
          {unusable ? (
            <Badge
              data-status={unusable}
              icon={STATUS_PILL[unusable].icon}
              size="sm"
              tone={STATUS_PILL[unusable].tone}
            >
              {t(`health.${unusable}`)}
            </Badge>
          ) : null}
        </span>
      }
    >
      <span className="text-muted-foreground text-xs">{activity}</span>
    </ChoiceCard>
  );
}

export function DuplicatesDialog({
  open,
  onOpenChange,
  groups,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: DuplicateGroup[];
}): JSX.Element {
  const { t, lang } = useT("accounts");
  const { t: tc } = useT();
  const queryClient = useQueryClient();
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [skipped, setSkipped] = useState<Record<string, boolean>>({});
  const [merging, setMerging] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const mergeRef = useRef<HTMLButtonElement | null>(null);
  const included = groups.filter((group) => !skipped[groupKey(group)]);
  const removing = included.reduce((sum, group) => sum + group.accounts.length - 1, 0);

  const keeperOf = (group: DuplicateGroup): string => {
    const chosen = choices[groupKey(group)];
    return chosen && group.accounts.some((account) => account.id === chosen)
      ? chosen
      : group.suggestedKeepId;
  };

  const onMerge = async () => {
    if (merging || included.length === 0) return;
    setMerging(true);
    setFailure(null);
    let removed = 0;
    let failed = 0;
    let lastError: unknown = null;
    try {
      for (const group of included) {
        try {
          const res = await mergeDuplicates({
            keepId: keeperOf(group),
            ids: group.accounts.map((account) => account.id),
          });
          removed += res.removed.length;
        } catch (error) {
          failed += 1;
          lastError = error;
        }
      }
    } finally {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.accounts.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.observe.accountActivity() }),
      ]);
      setMerging(false);
    }
    if (removed > 0) announce(t("duplicates.mergeSuccess", { count: removed }));
    if (failed === 0) onOpenChange(false);
    else setFailure(lastError);
  };

  return (
    <ResponsiveDialog
      description={t("duplicates.description")}
      dismissible={!merging}
      footer={
        <>
          <Button
            disabled={merging}
            onClick={() => {
              onOpenChange(false);
            }}
            variant="ghost"
          >
            {tc("actions.cancel")}
          </Button>
          <Button
            disabled={included.length === 0}
            loading={merging}
            onClick={() => void onMerge()}
            ref={mergeRef}
          >
            {removing > 0 ? t("duplicates.mergeCount", { count: removing }) : t("duplicates.merge")}
          </Button>
        </>
      }
      onOpenChange={onOpenChange}
      open={open}
      title={t("duplicates.title")}
    >
      <div className="flex flex-col gap-6">
        <MergePoints />
        {groups.map((group, index) => {
          const key = groupKey(group);
          const label = t("duplicates.groupLabel", {
            index: index + 1,
            count: group.accounts.length,
          });
          const on = !skipped[key];
          return (
            <section aria-label={label} className="flex min-w-0 flex-col gap-2" key={key}>
              <div className="flex min-w-0 flex-col gap-0.5">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1">
                  <h3 className="font-medium text-sm">{label}</h3>
                  <Label className="shrink-0" variant="option">
                    <Switch
                      checked={on}
                      disabled={merging}
                      onCheckedChange={(checked) => {
                        setSkipped((current) => ({ ...current, [key]: !checked }));
                      }}
                    />
                    {t("duplicates.include")}
                  </Label>
                </div>
                <p className="text-pretty text-muted-foreground text-xs">
                  {matchLine(group, t, lang)}
                </p>
              </div>
              <RadioGroup
                aria-label={t("duplicates.keepLabel", { index: index + 1 })}
                className="gap-2"
                disabled={merging || !on}
                onValueChange={(value) => {
                  setChoices((current) => ({ ...current, [key]: String(value) }));
                }}
                value={keeperOf(group)}
              >
                {group.accounts.map((account) => (
                  <DuplicateChoice
                    account={account}
                    key={account.id}
                    suggested={account.id === group.suggestedKeepId}
                  />
                ))}
              </RadioGroup>
            </section>
          );
        })}
        {failure ? (
          <ActionError
            error={failure}
            onDismiss={() => {
              mergeRef.current?.focus();
              setFailure(null);
            }}
            onRetry={() => {
              mergeRef.current?.focus();
              void onMerge();
            }}
          />
        ) : null}
      </div>
    </ResponsiveDialog>
  );
}
