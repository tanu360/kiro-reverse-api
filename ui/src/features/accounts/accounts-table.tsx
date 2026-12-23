import { type JSX, memo, type ReactNode, useCallback, useMemo } from "react";
import {
  DataTable,
  type DataTableCardContext,
  type DataTableColumn,
  type DataTableSort,
} from "@/components/shared/data-table";
import { ListCard, ListCardSkeleton } from "@/components/shared/list-card";
import { TruncatedText } from "@/components/shared/truncated-text";
import { Checkbox } from "@/components/ui/checkbox";
import type { Account } from "@/lib/api/types";
import { formatNumber } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { ACCOUNT_SORTS, type AccountSort } from "@/routes/-search";
import { AccountActivityLine, LiveStatusPill } from "./account-activity";
import {
  AccountFlags,
  AccountIdentity,
  AuthIcon,
  accountMeta,
  authIconNamesMethod,
  hasAuthIcon,
  LastUsedText,
  TokenExpiryText,
  UsageMeter,
  useAccountName,
} from "./account-cells";
import { defaultSortDesc } from "./account-model";
import { AccountRowActions, EnabledSwitch, type RowActionHandlers } from "./account-row-actions";
import { TagBadges } from "./account-tags";

const MEDIUM_UP = "hidden @4xl/data-table:table-cell";
const WIDE_ONLY = "hidden @5xl/data-table:table-cell";
const WIDEST_ONLY = "hidden @6xl/data-table:table-cell";
const ACTIONS_WIDTH = "w-32.5 pointer-coarse:w-38.5";

function width(classes: string): { className: string; headerClassName: string } {
  return { className: classes, headerClassName: classes };
}

const SORTABLE = new Set<string>(ACCOUNT_SORTS);

const accountRowId = (account: Account): string => account.id;
const renderAccountCardSkeleton = (): ReactNode => (
  <ListCardSkeleton action leading lines={1} meter stats={3} variant="row" />
);

interface AccountsTableProps extends RowActionHandlers {
  accounts: Account[];
  refreshKey: number;
  loading: boolean;
  pageSize: number;
  filtered: boolean;
  selected: ReadonlySet<string>;
  onSelectionChange: (next: Set<string>) => void;
  emptyState: ReactNode;
  sort: AccountSort | undefined;
  desc: boolean;
  onSortChange: (sort: AccountSort, desc: boolean) => void;
}

export const AccountsTable = memo(function AccountsTable({
  accounts,
  refreshKey,
  loading,
  pageSize,
  filtered,
  selected,
  onSelectionChange,
  emptyState,
  onTest,
  onDetails,
  sort,
  desc,
  onSortChange,
}: AccountsTableProps): JSX.Element {
  const { t, lang } = useT("accounts");
  const { t: tc } = useT();
  const accountName = useAccountName();

  const columns = useMemo<DataTableColumn<Account>[]>(
    () => [
      {
        id: "account",
        header: t("columns.account"),
        sortable: true,
        // inline-size containment lets a long address truncate instead of widening the column.
        cell: (account) => (
          <AccountIdentity
            account={account}
            className="w-full contain-inline-size"
            showPriority
            showTags
          />
        ),
      },
      {
        id: "status",
        header: t("columns.status"),
        sortable: true,
        ...width("w-36"),
        cell: (account) => (
          <div className="flex min-w-0 flex-col items-start gap-1">
            <LiveStatusPill account={account} size="sm" />
            <AccountActivityLine accountId={account.id} className="w-full contain-inline-size" />
          </div>
        ),
      },
      {
        id: "usage",
        header: t("columns.usage"),
        sortable: true,
        ...width("w-40"),
        cell: (account) => <UsageMeter account={account} />,
      },
      {
        id: "requests",
        header: t("columns.requests"),
        sortable: true,
        ...width(`w-24 ${MEDIUM_UP}`),
        align: "end",
        cell: (account) => formatNumber(account.requestCount, lang),
      },
      {
        id: "lastUsed",
        header: t("columns.lastUsed"),
        sortable: true,
        ...width(`w-32 ${WIDE_ONLY}`),
        cell: (account) => (
          <span className="text-muted-foreground">
            <LastUsedText account={account} style="narrow" />
          </span>
        ),
      },
      {
        id: "expiry",
        header: t("columns.expiry"),
        sortable: true,
        ...width(`w-28 ${WIDEST_ONLY}`),
        cell: (account) => <TokenExpiryText account={account} />,
      },
      {
        id: "enabled",
        header: t("columns.enabled"),
        ...width("w-20"),
        cell: (account) => <EnabledSwitch account={account} />,
      },
      {
        id: "actions",
        header: <span className="sr-only">{tc("table.actions")}</span>,
        align: "end",
        ...width(ACTIONS_WIDTH),
        sticky: "end",
        cell: (account) => (
          <AccountRowActions account={account} onDetails={onDetails} onTest={onTest} />
        ),
      },
    ],
    [t, tc, lang, onDetails, onTest],
  );

  const tableSort = useMemo<DataTableSort | null>(
    () => (sort ? { id: sort, desc } : null),
    [sort, desc],
  );
  const onTableSortChange = useCallback(
    (next: DataTableSort) => {
      if (SORTABLE.has(next.id)) onSortChange(next.id as AccountSort, next.desc);
    },
    [onSortChange],
  );
  const renderCard = useCallback(
    (account: Account, ctx: DataTableCardContext) => (
      <AccountCard account={account} ctx={ctx} onDetails={onDetails} onTest={onTest} />
    ),
    [onDetails, onTest],
  );
  const rowLabel = useCallback(
    (account: Account) => t("openDetails", { email: accountName(account).text }),
    [t, accountName],
  );
  const selectionRowLabel = useCallback(
    (account: Account) => accountName(account).text,
    [accountName],
  );
  const selection = useMemo(
    () => ({ selected, onChange: onSelectionChange, rowLabel: selectionRowLabel }),
    [selected, onSelectionChange, selectionRowLabel],
  );

  return (
    <DataTable
      caption={t("table.caption")}
      cardLayout="divided"
      cardsBelow="2xl"
      columns={columns}
      data={accounts}
      refreshKey={refreshKey}
      defaultSortDesc={defaultSortDesc}
      density="comfortable"
      emptyState={emptyState}
      filtered={filtered}
      getRowId={accountRowId}
      inset
      loading={loading}
      onRowClick={onDetails}
      onSortChange={onTableSortChange}
      pageSize={pageSize}
      renderCard={renderCard}
      renderCardSkeleton={renderAccountCardSkeleton}
      rowLabel={rowLabel}
      selection={selection}
      sort={tableSort}
    />
  );
});

const CARD_TAGS = 3;

function AccountCard({
  account,
  ctx,
  onTest,
  onDetails,
}: RowActionHandlers & { account: Account; ctx: DataTableCardContext }): JSX.Element {
  const { t, lang } = useT("accounts");
  const name = useAccountName()(account);
  return (
    <ListCard
      action={
        <span className="flex items-center gap-2">
          <EnabledSwitch account={account} />
          <AccountRowActions
            account={account}
            onDetails={onDetails}
            onTest={onTest}
            variant="menu"
          />
        </span>
      }
      leading={
        <Checkbox
          aria-label={t("selectAccount", { email: name.text })}
          checked={ctx.selected}
          onCheckedChange={ctx.toggleSelected}
        />
      }
      meta={
        <span className="flex min-w-0 items-center gap-2">
          <LiveStatusPill account={account} size="sm" />
          <span className="line-clamp-2 min-w-0 wrap-anywhere">
            {accountMeta(account, t, !authIconNamesMethod(account))}
          </span>
          <AccountFlags account={account} showPriority />
        </span>
      }
      onOpen={() => {
        onDetails(account);
      }}
      openLabel={t("openDetails", { email: name.text })}
      selected={ctx.selected}
      title={
        <span className="flex min-w-0 items-center gap-2 pe-0.5">
          <TruncatedText className={cn(name.mono && "font-mono text-meta")}>
            {name.text}
          </TruncatedText>
          {hasAuthIcon(account) ? <AuthIcon account={account} /> : null}
        </span>
      }
      variant="row"
    >
      <TagBadges max={CARD_TAGS} tags={account.tags} wrap />
      <UsageMeter account={account} />
      <AccountActivityLine accountId={account.id} className="h-5" />
      <dl className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)_minmax(0,1fr)] gap-3 text-meta">
        <Stat
          label={t("columns.requests")}
          value={<span className="tabular-nums">{formatNumber(account.requestCount, lang)}</span>}
        />
        <Stat
          label={t("columns.lastUsed")}
          value={<LastUsedText account={account} style="narrow" />}
        />
        <Stat label={t("columns.expiry")} value={<TokenExpiryText account={account} />} />
      </dl>
    </ListCard>
  );
}

function Stat({ label, value }: { label: string; value: ReactNode }): JSX.Element {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="truncate text-muted-foreground">{label}</dt>
      <dd className="truncate">{value}</dd>
    </div>
  );
}
