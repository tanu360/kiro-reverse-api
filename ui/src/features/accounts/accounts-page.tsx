import {
  Download01Icon,
  PlusIcon,
  Refresh01Icon,
  SearchXIcon,
  UsersRoundIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { type JSX, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { DataTableCard } from "@/components/shared/data-table-card";
import { DataTablePagination } from "@/components/shared/data-table-pagination";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorState } from "@/components/shared/error-state";
import { PageHeader } from "@/components/shared/page-header";
import { Button, ICON_BUTTON_PULL } from "@/components/ui/button";
import { CardPanel } from "@/components/ui/card";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { AddAccountDialog } from "@/features/add-account/add-account-dialog";
import { useMediaQuery } from "@/hooks/use-media-query";
import { announce } from "@/lib/announce";
import { accountRefsQuery, accountsPageQuery, refreshAllModels } from "@/lib/api/accounts";
import type { Account, AccountListParams, BatchAction } from "@/lib/api/types";
import { useT } from "@/lib/i18n";
import type { AccountSort, AccountsSearch } from "@/routes/-search";
import { AccountDetailSheet } from "./account-detail-sheet";
import {
  type AccountFailure,
  AccountFailureNotice,
  AccountFailureProvider,
} from "./account-failure";
import {
  type AccountFilters,
  defaultSortDesc,
  describeFailures,
  FILTER_DIMENSIONS,
  filterOptions,
} from "./account-model";
import { AccountsTable } from "./accounts-table";
import { AccountsToolbar } from "./accounts-toolbar";
import { BatchBar, useAccountNames, useAccountRefs, useBatchActions } from "./batch-bar";
import { BatchTagDialog } from "./batch-tag-dialog";
import { DuplicatesNotice } from "./duplicates-notice";
import { ExportDialog } from "./export-dialog";
import { ReloginProvider } from "./relogin-context";
import { TestAccountDialog } from "./test-account-dialog";
import { useAccount } from "./use-account";

const NO_ACCOUNTS: Account[] = [];
const PAGE_SIZES = [10, 25, 50, 100];
const DEFAULT_PAGE_SIZE = 25;

interface DialogTarget {
  id: string;
  open: boolean;
  session: number;
}

function useDialogTarget(): [DialogTarget | null, (id: string) => void, () => void] {
  const [target, setTarget] = useState<DialogTarget | null>(null);
  const open = useCallback((id: string) => {
    setTarget((current) => ({ id, open: true, session: (current?.session ?? 0) + 1 }));
  }, []);
  const close = useCallback(() => {
    setTarget((current) => (current ? { ...current, open: false } : current));
  }, []);
  return [target, open, close];
}

const SEARCH_DEBOUNCE_MS = 250;

function useSettledSearch(q: string | undefined): string | undefined {
  const [settled, setSettled] = useState(q);
  useEffect(() => {
    const timer = setTimeout(
      () => {
        setSettled(q);
      },
      q ? SEARCH_DEBOUNCE_MS : 0,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [q]);
  return q ? settled : undefined;
}

function shownSelectAll(root: HTMLElement | null): HTMLElement | null {
  const boxes = root?.querySelectorAll<HTMLElement>(
    '[data-slot="data-table"] thead [data-slot="checkbox"]:not([data-disabled]), [data-slot="data-table-select-all"] [data-slot="checkbox"]',
  );
  return (
    [...(boxes ?? [])].find(
      (box) => typeof box.checkVisibility !== "function" || box.checkVisibility(),
    ) ?? null
  );
}

export function AccountsPage(): JSX.Element {
  const { t } = useT("accounts");
  const { t: tc } = useT();
  const search = useSearch({ from: "/_app/accounts" });
  const navigate = useNavigate({ from: "/accounts" });
  const confirm = useConfirm();
  const phone = useMediaQuery("max-sm");

  const { q, status, plan, auth, region, enabled, tag, sort } = search;
  const filters = useMemo<AccountFilters>(
    () => ({ q, status, plan, auth, region, enabled, tag }),
    [q, status, plan, auth, region, enabled, tag],
  );
  const desc = search.order ? search.order === "desc" : sort ? defaultSortDesc(sort) : false;
  const pageSize = search.pageSize ?? DEFAULT_PAGE_SIZE;
  const settledQ = useSettledSearch(q);
  const view = useMemo<AccountListParams>(
    () => ({
      search: settledQ,
      status,
      plan,
      auth,
      region,
      enabled,
      tag,
      sort,
      order: sort ? (desc ? "desc" : "asc") : undefined,
    }),
    [settledQ, status, plan, auth, region, enabled, tag, sort, desc],
  );
  const query = useQuery(accountsPageQuery({ ...view, page: search.page, pageSize }));
  const data = query.data;
  const rows = data?.accounts ?? NO_ACCOUNTS;
  const total = data?.total ?? 0;
  const allAccounts = data?.allAccounts ?? 0;
  const page = query.isPlaceholderData ? (search.page ?? 1) : (data?.page ?? 1);
  const nothingToRefresh = !data?.inRotation;

  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [exportState, setExportState] = useState<{ open: boolean; ids?: string[] }>({
    open: false,
  });
  const [tagState, setTagState] = useState<{ open: boolean; ids: string[] }>({
    open: false,
    ids: [],
  });
  const [detail, openDetail, closeDetail] = useDialogTarget();
  const [test, openTest, closeTest] = useDialogTarget();
  const [relogin, openRelogin, closeRelogin] = useDialogTarget();
  const listRef = useRef<HTMLDivElement | null>(null);
  const refreshAllRef = useRef<HTMLButtonElement | null>(null);
  const [failure, setFailure] = useState<AccountFailure | null>(null);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const fallbackFocus = useCallback(
    () => shownSelectAll(listRef.current) ?? refreshAllRef.current,
    [],
  );

  const clearSelection = () => {
    const active = document.activeElement;
    if (!active || active === document.body || active.closest('[data-slot="batch-bar"]')) {
      shownSelectAll(listRef.current)?.focus();
    }
    setSelected(new Set());
  };

  const selectedIds = [...selected];
  const queryClient = useQueryClient();
  const readRefs = useAccountRefs();
  const namesIn = useAccountNames();
  const batch = useBatchActions({
    selectedIds,
    select: (ids) => {
      if (ids.length > 0) setSelected(new Set(ids));
      else clearSelection();
    },
    report: setFailure,
    target: (action: BatchAction) => {
      const bar = listRef.current?.querySelector('[data-slot="batch-bar"]');
      return (
        bar?.querySelector<HTMLElement>(`[data-batch-action="${action}"]`) ??
        shownSelectAll(listRef.current)
      );
    },
  });

  const refs = useQuery({
    ...accountRefsQuery(),
    enabled: selected.size > 0 || failure !== null,
  });
  // A cached list may lack a new account, so only a finished fetch counts.
  const existing = refs.isFetching ? undefined : refs.data;

  if (existing) {
    const ids = new Set(existing.map((account) => account.id));
    if (selectedIds.some((id) => !ids.has(id))) {
      setSelected(new Set(selectedIds.filter((id) => ids.has(id))));
    }
    const failed = failure?.accountIds ?? (failure?.accountId ? [failure.accountId] : []);
    if (failed.length > 0 && !failed.some((id) => ids.has(id))) setFailure(null);
  }

  const updateSearch = useCallback(
    (patch: Partial<AccountsSearch>, replace = true) => {
      void navigate({ search: (prev) => ({ ...prev, ...patch }), replace });
    },
    [navigate],
  );
  const setFilters = useCallback(
    (patch: Partial<AccountFilters>) => {
      updateSearch({ ...patch, page: undefined });
    },
    [updateSearch],
  );
  const clearFilters = useCallback(() => {
    setFilters(Object.fromEntries(["q", ...FILTER_DIMENSIONS].map((key) => [key, undefined])));
  }, [setFilters]);
  const setSort = useCallback(
    (next: AccountSort | undefined, nextDesc: boolean) => {
      updateSearch({
        sort: next,
        order: next ? (nextDesc ? "desc" : "asc") : undefined,
        page: undefined,
      });
    },
    [updateSearch],
  );
  const setAddOpen = useCallback(
    (open: boolean) => {
      updateSearch({ add: open ? true : undefined }, false);
    },
    [updateSearch],
  );

  const runRefreshAll = async () => {
    setFailure(null);
    setRefreshingAll(true);
    const target = () => refreshAllRef.current;
    try {
      const result = await refreshAllModels();
      const failed = result.failed;
      if (failed > 0) {
        const title = t("models.refreshAllPartial", { count: result.models, failed });
        const names = namesIn(await readRefs().catch(() => []));
        const details = describeFailures(result.results, names, t);
        setFailure({
          error: null,
          message: details ? tc("text.joinSentences", { first: title, second: details }) : title,
          retry: () => void runRefreshAll(),
          target,
        });
      } else {
        announce(t("models.refreshAllDone", { count: result.models }));
      }
    } catch (error) {
      setFailure({ error, retry: () => void runRefreshAll(), target });
    } finally {
      setRefreshingAll(false);
    }
  };

  const onRefreshAllModels = async () => {
    if (refreshingAll) return;
    const ok = await confirm({
      title: t("models.refreshAll"),
      description: t("models.confirmRefreshAll"),
      confirmLabel: t("models.refreshAll"),
    });
    if (!ok) return;
    await runRefreshAll();
  };

  const listEmpty = allAccounts === 0;
  const onExport = useCallback(
    (ids?: string[]) => {
      if (!listEmpty) setExportState({ open: true, ids });
    },
    [listEmpty],
  );
  const onExportOpenChange = useCallback((open: boolean) => {
    setExportState((current) => ({ ...current, open }));
  }, []);

  const onTest = useCallback(
    (account: Account) => {
      openTest(account.id);
    },
    [openTest],
  );
  const onDetails = useCallback(
    (account: Account) => {
      openDetail(account.id);
    },
    [openDetail],
  );
  const onRelogin = useCallback(
    (account: Account) => {
      openRelogin(account.id);
    },
    [openRelogin],
  );

  const hasFilters =
    Boolean(q) || FILTER_DIMENSIONS.some((dimension) => filters[dimension] !== undefined);
  const emptyState = useMemo(
    () =>
      listEmpty ? (
        <EmptyState
          action={
            <Button
              onClick={() => {
                setAddOpen(true);
              }}
            >
              <HugeiconsIcon icon={PlusIcon} aria-hidden="true" />
              {t("actions.add")}
            </Button>
          }
          description={t("empty.body")}
          icon={UsersRoundIcon}
          title={t("empty.title")}
        />
      ) : (
        <EmptyState
          action={
            hasFilters ? (
              <Button onClick={clearFilters} variant="secondary">
                {tc("actions.clearFilters")}
              </Button>
            ) : undefined
          }
          description={tc("state.noMatchesBody")}
          icon={SearchXIcon}
          title={tc("state.noMatches")}
          variant="compact"
        />
      ),
    [listEmpty, hasFilters, setAddOpen, clearFilters, t, tc],
  );

  const testAccount = useAccount(test?.id);
  const reloginAccount = useAccount(relogin?.id);
  const noAccounts = !query.isPending && !query.isError && listEmpty;
  const loadFailed = query.isError && !query.data;

  const onPageSizeChange = useCallback(
    (size: number) => {
      updateSearch({
        pageSize: size === DEFAULT_PAGE_SIZE ? undefined : (size as AccountsSearch["pageSize"]),
        page: undefined,
      });
    },
    [updateSearch],
  );

  const pageSelected =
    !query.isPlaceholderData &&
    q === settledQ &&
    total > rows.length &&
    rows.length > 0 &&
    rows.every((account) => selected.has(account.id));
  const matchingRefs = useQuery({ ...accountRefsQuery(view), enabled: pageSelected });
  const offerAll = pageSelected && !matchingRefs.data?.every((account) => selected.has(account.id));
  const [selectingAll, setSelectingAll] = useState(false);
  const selectAllMatching = async () => {
    setFailure(null);
    setSelectingAll(true);
    try {
      const matching = await queryClient.query(accountRefsQuery(view));
      shownSelectAll(listRef.current)?.focus();
      setSelected((current) => new Set([...current, ...matching.map((account) => account.id)]));
    } catch (error) {
      setFailure({ error, retry: () => void selectAllMatching() });
    } finally {
      setSelectingAll(false);
    }
  };
  const tagsInUse = useMemo(
    () => filterOptions(data?.filters.tag ?? [], "tag", t).map((option) => option.label),
    [data, t],
  );

  const pending = query.isPending;
  const tabActions = useMemo(
    () =>
      phone ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                aria-label={t("actions.export")}
                className={ICON_BUTTON_PULL["icon-sm"].end}
                disabled={pending}
                onClick={() => {
                  onExport();
                }}
                size="icon-sm"
                variant="quiet"
              />
            }
          >
            <HugeiconsIcon icon={Download01Icon} aria-hidden="true" />
          </TooltipTrigger>
          <TooltipPopup>{t("actions.export")}</TooltipPopup>
        </Tooltip>
      ) : (
        <Button
          className="-me-2.5"
          disabled={pending}
          onClick={() => {
            onExport();
          }}
          size="sm"
          variant="quiet"
        >
          <HugeiconsIcon icon={Download01Icon} aria-hidden="true" />
          {t("actions.export")}
        </Button>
      ),
    [phone, pending, onExport, t],
  );

  const toolbar =
    noAccounts || loadFailed ? undefined : (
      <AccountsToolbar
        desc={desc}
        filters={filters}
        filterValues={data?.filters}
        loading={pending}
        onClearFilters={clearFilters}
        onFiltersChange={setFilters}
        onPageSizeChange={onPageSizeChange}
        onSortChange={setSort}
        pageSize={pageSize}
        pageSizeOptions={PAGE_SIZES}
        shown={total}
        sort={sort}
        tabActions={tabActions}
        total={allAccounts}
      />
    );

  const pager =
    total > PAGE_SIZES[0] ? (
      <DataTablePagination
        onPageChange={(next) => {
          updateSearch({ page: next > 1 ? next : undefined }, false);
        }}
        page={page}
        pageSize={pageSize}
        total={total}
      />
    ) : null;

  return (
    <ReloginProvider onRelogin={onRelogin}>
      <AccountFailureProvider fallbackFocus={fallbackFocus} report={setFailure}>
        <PageHeader
          actions={
            noAccounts ? undefined : (
              <>
                <RefreshModelsReason show={nothingToRefresh}>
                  <Button
                    disabled={nothingToRefresh}
                    loading={refreshingAll}
                    loadingText={t("models.refreshing")}
                    onClick={() => void onRefreshAllModels()}
                    ref={refreshAllRef}
                    variant="secondary"
                  >
                    <HugeiconsIcon icon={Refresh01Icon} aria-hidden="true" />
                    {t("models.refreshAll")}
                  </Button>
                </RefreshModelsReason>
                <Button
                  onClick={() => {
                    setAddOpen(true);
                  }}
                >
                  <HugeiconsIcon icon={PlusIcon} aria-hidden="true" />
                  {t("actions.add")}
                </Button>
              </>
            )
          }
          description={t("description")}
          title={t("title")}
        />

        <div className="flex min-w-0 flex-col gap-4" ref={listRef}>
          {noAccounts ? null : <DuplicatesNotice />}
          <DataTableCard className="@container/accounts" toolbar={toolbar}>
            {loadFailed ? (
              <ErrorState
                error={query.error}
                onRetry={() => void query.refetch()}
                title={t("loadError")}
              />
            ) : (
              <>
                {failure ? (
                  <CardPanel>
                    <AccountFailureNotice
                      failure={failure}
                      fallbackFocus={fallbackFocus}
                      report={setFailure}
                    />
                  </CardPanel>
                ) : null}
                {offerAll ? (
                  <CardPanel className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 text-sm">
                    <p>{t("selectAll.page", { count: rows.length })}</p>
                    <Button
                      loading={selectingAll}
                      onClick={() => void selectAllMatching()}
                      size="sm"
                      variant="secondary"
                    >
                      {t(hasFilters ? "selectAll.matching" : "selectAll.all", { count: total })}
                    </Button>
                  </CardPanel>
                ) : null}
                <AccountsTable
                  accounts={rows}
                  refreshKey={query.dataUpdatedAt}
                  desc={desc}
                  emptyState={emptyState}
                  filtered={hasFilters && !listEmpty}
                  loading={pending}
                  onDetails={onDetails}
                  onSelectionChange={setSelected}
                  onSortChange={setSort}
                  onTest={onTest}
                  pageSize={pageSize}
                  selected={selected}
                  sort={sort}
                />
              </>
            )}
          </DataTableCard>
          {pager}
          {selected.size > 0 ? (
            <BatchBar
              onClear={clearSelection}
              onExport={() => {
                onExport(selectedIds);
              }}
              onRun={(action) => void batch.run(action)}
              onTags={() => {
                setTagState({ open: true, ids: selectedIds });
              }}
              running={batch.running}
              selectedIds={selectedIds}
            />
          ) : null}
        </div>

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
        {test && testAccount ? (
          <TestAccountDialog
            account={testAccount}
            key={`test-${String(test.session)}`}
            onOpenChange={(open) => {
              if (!open) closeTest();
            }}
            open={test.open}
          />
        ) : null}
        <ExportDialog
          initialSelection={exportState.ids}
          onOpenChange={onExportOpenChange}
          open={exportState.open}
        />
        <BatchTagDialog
          ids={tagState.ids}
          finalFocus={() =>
            listRef.current?.querySelector('[data-slot="batch-bar"]')
              ? true
              : (shownSelectAll(listRef.current) ?? true)
          }
          onDone={(failedIds) => {
            if (failedIds.length > 0) {
              setSelected(new Set(failedIds));
              setTagState({ open: true, ids: failedIds });
              return;
            }
            setTagState((current) => ({ ...current, open: false }));
            setSelected(new Set());
          }}
          onOpenChange={(open) => {
            setTagState((current) => ({ ...current, open }));
          }}
          open={tagState.open}
          tagsInUse={tagsInUse}
        />
        <AddAccountDialog onOpenChange={setAddOpen} open={search.add === true} />
        {relogin && reloginAccount ? (
          <AddAccountDialog
            key={`relogin-${String(relogin.session)}`}
            onOpenChange={(open) => {
              if (!open) closeRelogin();
            }}
            open={relogin.open}
            relogin={reloginAccount}
          />
        ) : null}
      </AccountFailureProvider>
    </ReloginProvider>
  );
}

function RefreshModelsReason({
  show,
  children,
}: {
  show: boolean;
  children: JSX.Element;
}): JSX.Element {
  const { t } = useT("accounts");
  if (!show) return children;
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex" />}>{children}</TooltipTrigger>
      <TooltipPopup>{t("models.refreshAllNone")}</TooltipPopup>
    </Tooltip>
  );
}
