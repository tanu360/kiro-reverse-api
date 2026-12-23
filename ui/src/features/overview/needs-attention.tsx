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
  useEffect,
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

/** Rows the card lists; the header link opens the whole group on the Accounts page. */
const LIMIT = 5;

/** A dialog that can open again on the same account: each open is a new session. */
interface DialogTarget {
  id: string;
  open: boolean;
  session: number;
}

/** One dialog's target and its open and close, as the Accounts page keeps them. */
export function useDialogTarget(): [DialogTarget | null, (id: string) => void, () => void] {
  const [target, setTarget] = useState<DialogTarget | null>(null);
  const open = useCallback(
    (id: string) =>
      setTarget((current) => ({ id, open: true, session: (current?.session ?? 0) + 1 })),
    [],
  );
  const close = useCallback(
    () => setTarget((current) => (current ? { ...current, open: false } : current)),
    [],
  );
  return [target, open, close];
}

interface AttentionRow {
  account: Account;
  status: AccountStatus;
}

/**
 * The accounts that need a look (banned, suspended, no token, out of credits, at a credit limit,
 * token expired),
 * worst status first and, within one status, the most recently used first.
 */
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

/** Why the account is in the list, in one muted line. */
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

/** The sign-in mark in a round chip; a person for a method without a mark. */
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

/**
 * The obvious fix. Both refresh fixes call the usage refresh (refreshAccountNow), named for what
 * it does to the row: it renews an expired token before it reads the usage, and it asks Kiro
 * about a suspended account again. A sign-in for a missing token (nothing to refresh) and for an
 * auth ban, which the sign-in lifts. Otherwise the details, where the reason and the account's
 * settings are.
 */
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
  /** The account whose focused refresh may drop focus when it leaves the list; null on failure. */
  onRefreshFocus: (id: string | null) => void;
}): JSX.Element {
  const { t } = useT("accounts");
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  // A failed refresh is said above the list; its close and Try again come back to this button.
  const refresh = useRefreshAccount(row.account.id, () => buttonRef.current);
  // The card's ReloginHost opens the dialog.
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
              refresh.mutate(undefined, { onError: () => onRefreshFocus(null) });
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
    // 14 px, as every list and table row; without it the row took the page's 16 px.
    <li className="flex items-center gap-3 px-4 py-3 text-sm" data-status={row.status}>
      <AuthChip account={row.account} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {/* One line: the name gives way (truncates) before the status pill would wrap. */}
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
    // A link: it keeps its label in a compact header (a lone arrow says nothing).
    <KeepLabels>
      <Button
        // The visible "View all" stays the name (label in name); the longer line is read after it.
        aria-description={t("attention.viewAll")}
        // The arrow, not the invisible box, lines up with the card's content edge: the sm button's
        // end inset less the arrow's 3 px pull, plus the empty margin inside the arrow's box.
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

/**
 * Needs attention: the accounts that are banned, suspended, without a token, out of credits or
 * on an expired token, worst first (at most five), each with its reason and one fix. The header
 * link opens the whole group on the Accounts page.
 */
export function NeedsAttention(): JSX.Element {
  const { t } = useT("overview");
  const query = useQuery(accountsQuery());
  const reasonOf = useReason();
  const [detail, openDetail, closeDetail] = useDialogTarget();
  // One clock per fetch, so a re-render does not move an account between statuses.
  const nowSec = Math.floor((query.dataUpdatedAt || Date.now()) / 1000);
  const allowOverUsage = useAllowOverUsage();
  const rows = useMemo(
    () => (query.data ? attentionRows(query.data, nowSec, allowOverUsage) : []),
    [query.data, nowSec, allowOverUsage],
  );
  const onDetails = useCallback((account: Account) => openDetail(account.id), [openDetail]);

  // A refreshed account leaves the list, and its focused button with it: focus the next row's
  // fix (the previous one at the end of the list), else View all once the list is empty.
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
  // A failed refresh, said above the list (one line, Try again and close).
  const [failure, setFailure] = useState<AccountFailure | null>(null);
  const focusViewAll = useCallback(() => viewAllRef.current, []);
  // It goes with its account once that leaves the list (healthy again, or deleted).
  useEffect(() => {
    const id = failure?.accountId;
    if (id && query.data && !rows.some((row) => row.account.id === id)) setFailure(null);
  }, [failure, query.data, rows]);
  useLayoutEffect(() => {
    const pending = focusAfterRefresh.current;
    if (!pending || rows.some((row) => row.account.id === pending.id)) return;
    focusAfterRefresh.current = null;
    // Only when focus was lost with the button (on <body>), not after the user moved it on.
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    const fixes = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-fix]") ?? []);
    (fixes[Math.min(pending.index, fixes.length - 1)] ?? viewAllRef.current)?.focus();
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
          // Not flex-1: the card stretches beside Traffic, and the list stays right under it.
          <CardPanel className="flex-none">
            <AccountFailureNotice
              failure={{
                ...failure,
                // Try again may take the row out of the list, as a click's refresh does: focus
                // (back on its button) stays in the list.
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
            key={`detail-${detail.session}`}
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
