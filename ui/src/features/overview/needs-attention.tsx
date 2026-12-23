import {
  ArrowUpRight01Icon,
  CheckmarkCircle02Icon,
  Flag02Icon,
  Login03Icon,
  PanelRightOpenIcon,
  Refresh01Icon,
  UserIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  type JSX,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorState } from "@/components/shared/error-state";
import { SectionCard } from "@/components/shared/section-card";
import { TruncatedText } from "@/components/shared/truncated-text";
import { BUTTON_END_ICON, Button } from "@/components/ui/button";
import { CardPanel } from "@/components/ui/card";
import { KeepLabels } from "@/components/ui/compact-actions";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import {
  AuthIcon,
  hasAuthIcon,
  StatusPill,
  useAccountName,
} from "@/features/accounts/account-cells";
import { AccountDetailSheet } from "@/features/accounts/account-detail-sheet";
import {
  type AccountFailure,
  AccountFailureNotice,
  AccountFailureProvider,
} from "@/features/accounts/account-failure";
import {
  accountStatus,
  BAN_REASON_AUTH_FAILED,
  formatCreditAmount,
  formatResetDate,
  statusGroup,
} from "@/features/accounts/account-model";
import { useOpenRelogin } from "@/features/accounts/relogin-context";
import { ReloginHost } from "@/features/accounts/relogin-host";
import { useRefreshAccount } from "@/features/accounts/use-account-actions";
import { useAllowOverUsage } from "@/features/accounts/use-allow-over-usage";
import { accountsQuery } from "@/lib/api/accounts";
import { serverDataText } from "@/lib/api/server-errors";
import type { Account } from "@/lib/api/types";
import { formatDateTime } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { ACCOUNT_STATUSES, type AccountStatus } from "@/routes/-search";

const LIMIT = 5;

interface DialogTarget {
  id: string;
  open: boolean;
  session: number;
}

export function useDialogTarget(): [DialogTarget | null, (id: string) => void, () => void] {
  const [target, setTarget] = useState<DialogTarget | null>(null);
  const open = useCallback((id: string) => {
    setTarget((current) => ({ id, open: true, session: (current?.session ?? 0) + 1 }));
  }, []);
  const close = useCallback(() => {
    setTarget((current) => (current ? { ...current, open: false } : current));
  }, []);
  return [target, open, close];
}

interface AttentionRow {
  account: Account;
  status: AccountStatus;
}

export function attentionRows(
  accounts: readonly Account[],
  nowSec: number,
  allowOverUsage = false,
): AttentionRow[] {
  return accounts
    .map((account) => ({ account, status: accountStatus(account, nowSec, allowOverUsage) }))
    .filter((row) => statusGroup(row.status) === "attention")
    .sort(
      (a, b) =>
        ACCOUNT_STATUSES.indexOf(a.status) - ACCOUNT_STATUSES.indexOf(b.status) ||
        b.account.lastUsed - a.account.lastUsed,
    );
}

function useReason(): (row: AttentionRow) => string | null {
  const { t, lang } = useT("overview");
  const { t: ta } = useT("accounts");
  return ({ account, status }) => {
    switch (status) {
      case "banned":
      case "suspended":
        return serverDataText(account.banReason, ta) || ta(`lockedSwitch.${status}`);
      case "noToken":
        return t("attention.reason.noToken");
      case "outOfCredits":
        return account.nextResetDate
          ? t("attention.reason.outOfCreditsReset", {
              date: formatResetDate(account.nextResetDate, lang),
            })
          : t("attention.reason.outOfCredits");
      case "creditLimit": {
        const limit = formatCreditAmount(account.creditLimit, lang);
        return account.nextResetDate
          ? t("attention.reason.creditLimitReset", {
              limit,
              date: formatResetDate(account.nextResetDate, lang),
            })
          : t("attention.reason.creditLimit", { limit });
      }
      case "expired":
        return t("attention.reason.expired", { time: formatDateTime(account.expiresAt, lang) });
      default:
        return null;
    }
  };
}

function AuthChip({ account }: { account: Account }): JSX.Element {
  return (
    <span className="grid size-8 shrink-0 place-items-center rounded-full border border-border-subtle bg-surface-2 text-muted-foreground">
      {hasAuthIcon(account) ? (
        <AuthIcon account={account} />
      ) : (
        <HugeiconsIcon icon={UserIcon} aria-hidden="true" className="size-4" />
      )}
    </span>
  );
}

type AttentionFix = "refreshToken" | "checkAgain" | "relogin" | "details";

export function attentionFix({ account, status }: AttentionRow): AttentionFix {
  switch (status) {
    case "expired":
      return "refreshToken";
    case "noToken":
      return "relogin";
    case "suspended":
      return "checkAgain";
    case "banned":
      return account.banReason === BAN_REASON_AUTH_FAILED ? "relogin" : "details";
    default:
      return "details";
  }
}

const FIX_ICONS = {
  refreshToken: Refresh01Icon,
  checkAgain: Refresh01Icon,
  relogin: Login03Icon,
  details: PanelRightOpenIcon,
} as const;

const FIX_LABELS = {
  refreshToken: "actions.refreshToken",
  checkAgain: "actions.checkAgain",
  relogin: "actions.relogin",
  details: "actions.details",
} as const;

function FixAction({
  row,
  onDetails,
  onRefreshFocus,
}: {
  row: AttentionRow;
  onDetails: (account: Account) => void;
  onRefreshFocus: (id: string | null) => void;
}): JSX.Element {
  const { t } = useT("accounts");
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const refresh = useRefreshAccount(row.account.id, () => buttonRef.current);
  const openRelogin = useOpenRelogin();
  const fix = attentionFix(row);
  const label = t(FIX_LABELS[fix]);
  const refreshes = fix === "refreshToken" || fix === "checkAgain";
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            aria-label={label}
            data-fix=""
            loading={refreshes && refresh.isPending}
            ref={buttonRef}
            onClick={(event) => {
              if (fix === "relogin") {
                openRelogin?.(row.account);
                return;
              }
              if (fix === "details") {
                onDetails(row.account);
                return;
              }
              if (document.activeElement === event.currentTarget) onRefreshFocus(row.account.id);
              refresh.mutate(undefined, {
                onError: () => {
                  onRefreshFocus(null);
                },
              });
            }}
            size="icon-sm"
            variant="outline"
          />
        }
      >
        <HugeiconsIcon icon={FIX_ICONS[fix]} aria-hidden="true" />
      </TooltipTrigger>
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  );
}

function AttentionItem({
  row,
  reason,
  onDetails,
  onRefreshFocus,
}: {
  row: AttentionRow;
  reason: string | null;
  onDetails: (account: Account) => void;
  onRefreshFocus: (id: string | null) => void;
}): JSX.Element {
  const name = useAccountName()(row.account);
  return (
    <li className="flex items-center gap-3 px-4 py-3 text-sm" data-status={row.status}>
      <AuthChip account={row.account} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-2">
          <TruncatedText className={cn("font-medium", name.mono && "font-mono text-meta")}>
            {name.text}
          </TruncatedText>
          <StatusPill account={row.account} plain size="sm" />
        </div>
        {reason ? (
          <TruncatedText className="text-meta text-muted-foreground">{reason}</TruncatedText>
        ) : null}
      </div>
      <FixAction onDetails={onDetails} onRefreshFocus={onRefreshFocus} row={row} />
    </li>
  );
}

function ViewAllLink({ focusRef }: { focusRef: RefObject<HTMLElement | null> }): JSX.Element {
  const { t } = useT("overview");
  const { t: tc } = useT();
  return (
    <KeepLabels>
      <Button
        aria-description={t("attention.viewAll")}
        className="-me-2 sm:-me-2.5"
        ref={(element) => {
          focusRef.current = element;
        }}
        render={<Link search={{ status: "attention" }} to="/accounts" />}
        size="sm"
        variant="ghost"
      >
        {tc("actions.viewAll")}
        <HugeiconsIcon icon={ArrowUpRight01Icon} aria-hidden="true" className={BUTTON_END_ICON} />
      </Button>
    </KeepLabels>
  );
}

export function NeedsAttention(): JSX.Element {
  const { t } = useT("overview");
  const query = useQuery(accountsQuery());
  const reasonOf = useReason();
  const [detail, openDetail, closeDetail] = useDialogTarget();
  const nowSec = Math.floor(query.dataUpdatedAt / 1000);
  const allowOverUsage = useAllowOverUsage();
  const rows = useMemo(
    () => (query.data ? attentionRows(query.data, nowSec, allowOverUsage) : []),
    [query.data, nowSec, allowOverUsage],
  );
  const onDetails = useCallback(
    (account: Account) => {
      openDetail(account.id);
    },
    [openDetail],
  );

  const listRef = useRef<HTMLUListElement>(null);
  const viewAllRef = useRef<HTMLElement>(null);
  const focusAfterRefresh = useRef<{ id: string; index: number } | null>(null);
  const onRefreshFocus = useCallback(
    (id: string | null) => {
      const index = id === null ? -1 : rows.findIndex((row) => row.account.id === id);
      focusAfterRefresh.current = id === null || index < 0 ? null : { id, index };
    },
    [rows],
  );
  const [failure, setFailure] = useState<AccountFailure | null>(null);
  const focusViewAll = useCallback(() => viewAllRef.current, []);
  const failedId = failure?.accountId;
  if (failedId && query.data && !rows.some((row) => row.account.id === failedId)) setFailure(null);
  useLayoutEffect(() => {
    const pending = focusAfterRefresh.current;
    if (!pending || rows.some((row) => row.account.id === pending.id)) return;
    focusAfterRefresh.current = null;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    const fixes = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-fix]") ?? []);
    (fixes.at(Math.min(pending.index, fixes.length - 1)) ?? viewAllRef.current)?.focus();
  }, [rows]);

  let body: JSX.Element;
  if (query.isPending) {
    body = (
      <ul aria-hidden="true" className="flex flex-col">
        {[0, 1, 2].map((index) => (
          <li className="flex items-center gap-3 px-4 py-2.5" key={index}>
            <Skeleton className="size-8 rounded-full" />
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3 w-56" />
            </div>
          </li>
        ))}
      </ul>
    );
  } else if (query.isError && !query.data) {
    body = (
      <CardPanel>
        <ErrorState
          compact
          error={query.error}
          onRetry={() => void query.refetch()}
          title={t("errors.accounts")}
        />
      </CardPanel>
    );
  } else if (rows.length === 0) {
    body = (
      <CardPanel className="py-6">
        <EmptyState
          description={t("attention.emptyBody")}
          icon={CheckmarkCircle02Icon}
          title={t("attention.empty")}
          variant="compact"
        />
      </CardPanel>
    );
  } else {
    const retry = failure?.retry;
    const failedId = failure?.accountId;
    body = (
      <>
        {failure ? (
          <CardPanel className="flex-none">
            <AccountFailureNotice
              failure={{
                ...failure,
                retry: retry
                  ? () => {
                      if (failedId) onRefreshFocus(failedId);
                      retry();
                    }
                  : undefined,
              }}
              fallbackFocus={focusViewAll}
              report={setFailure}
            />
          </CardPanel>
        ) : null}
        <ul className="flex flex-col divide-y divide-border-subtle" ref={listRef}>
          {rows.slice(0, LIMIT).map((row) => (
            <AttentionItem
              key={row.account.id}
              onDetails={onDetails}
              onRefreshFocus={onRefreshFocus}
              reason={reasonOf(row)}
              row={row}
            />
          ))}
        </ul>
      </>
    );
  }

  return (
    <ReloginHost>
      <AccountFailureProvider fallbackFocus={focusViewAll} report={setFailure}>
        <SectionCard
          actions={<ViewAllLink focusRef={viewAllRef} />}
          description={query.data ? t("attention.count", { count: rows.length }) : undefined}
          descriptionVariant="inline"
          icon={Flag02Icon}
          id="overview-attention"
          slim
          title={t("attention.title")}
        >
          {body}
        </SectionCard>
        {detail ? (
          <AccountDetailSheet
            accountId={detail.id}
            key={`detail-${String(detail.session)}`}
            onOpenChange={(open) => {
              if (!open) closeDetail();
            }}
            open={detail.open}
          />
        ) : null}
      </AccountFailureProvider>
    </ReloginHost>
  );
}
