import { InboxIcon, SearchXIcon } from "@hugeicons/core-free-icons";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { type JSX, memo, useCallback, useId, useMemo, useRef, useState } from "react";
import { DataTable, type DataTableSort } from "@/components/shared/data-table";
import { DataTableCard } from "@/components/shared/data-table-card";
import { DataTablePagination } from "@/components/shared/data-table-pagination";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorState } from "@/components/shared/error-state";
import { Button } from "@/components/ui/button";
import {
  type RequestSheetHandle,
  SteppedRequestSheet,
} from "@/features/requests/request-detail-sheet";
import { defaultSortDesc, PAGE_SIZES } from "@/features/requests/request-model";
import {
  RequestCard,
  useRequestColumns,
  useRequestSummary,
} from "@/features/requests/requests-columns";
import { RequestsToolbar } from "@/features/requests/requests-toolbar";
import type { RequestRecord } from "@/lib/api/types";
import {
  USER_REQUEST_SORTS,
  type UserRequest,
  type UserRequestSort,
  userRequestsQuery,
} from "@/lib/api/user-panel";
import { formatDateTime, formatNumber } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const DEFAULT_PAGE_SIZE = PAGE_SIZES[0];
const DEFAULT_SORT: UserRequestSort = "time";
// Matches maxUserRequestsRows in proxy/user_api.go; deeper pages return the last one within it.
const MAX_PAGED_ROWS = 10_000;

type Status = "success" | "failed" | undefined;

const HOLDER_VIEW = { accounts: false, messages: false, details: true } as const;

function isUserSort(value: string): value is UserRequestSort {
  return (USER_REQUEST_SORTS as readonly string[]).includes(value);
}

function toRecord(row: UserRequest): RequestRecord {
  return {
    ts: row.ts,
    accountId: "",
    apiKeyId: "",
    apiKeyMasked: "",
    email: "",
    model: row.model,
    inTokens: row.inTokens,
    outTokens: row.outTokens,
    totalTokens: row.totalTokens,
    cacheReadTokens: row.cacheReadTokens,
    cacheWriteTokens: row.cacheWriteTokens,
    credits: row.credits,
    success: row.success,
    status: row.status,
    message: "",
    endpoint: row.endpoint || undefined,
    client: row.client || undefined,
    durationMs: row.durationMs,
    errorType: row.errorType || undefined,
    requestId: row.requestId || undefined,
    tries: row.tries,
  };
}

function rowId(record: RequestRecord, index: number): string {
  return record.requestId ?? `${String(record.ts)}-${String(index)}`;
}

export const RecentRequestsCard = memo(function RecentRequestsCard(): JSX.Element {
  const { t } = useT("user-panel");
  const { t: tr, lang } = useT("requests");
  const requestSummary = useRequestSummary(HOLDER_VIEW.accounts);
  const headingId = useId();
  const [status, setStatus] = useState<Status>(undefined);
  const [sort, setSort] = useState<UserRequestSort>(DEFAULT_SORT);
  const [desc, setDesc] = useState(defaultSortDesc(DEFAULT_SORT));
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const query = useQuery({
    ...userRequestsQuery({
      page,
      pageSize,
      status: status === "failed" ? "error" : (status ?? "all"),
      sort,
      order: desc ? "desc" : "asc",
    }),
    placeholderData: keepPreviousData,
  });
  const columns = useRequestColumns(HOLDER_VIEW);
  const sheet = useRef<RequestSheetHandle>(null);
  const sectionRef = useRef<HTMLElement>(null);

  const { data, error, isError } = query;
  const hasData = data !== undefined;
  const rows = useMemo(() => (data?.requests ?? []).map(toRecord), [data]);
  const openRow = useCallback((row: RequestRecord) => sheet.current?.open(row), []);
  const renderCard = useCallback(
    (row: RequestRecord) => (
      <RequestCard onOpen={() => openRow(row)} record={row} {...HOLDER_VIEW} />
    ),
    [openRow],
  );
  const shownPage = data?.page ?? page;
  const shownSize = data?.pageSize ?? pageSize;
  const total = data?.total ?? 0;
  const filtered = status !== undefined;
  const outOfRange = hasData && rows.length === 0 && total > 0 && shownPage > 1;
  const counts = data?.counts
    ? { success: data.counts.succeeded, failed: data.counts.failed }
    : undefined;

  const changeSort = (next: string, nextDesc: boolean) => {
    if (!isUserSort(next)) return;
    setSort(next);
    setDesc(nextDesc);
    setPage(1);
  };
  const focusStatusTab = (which: "first" | "selected") => {
    const tab = which === "first" ? '[role="tab"]' : '[role="tab"][aria-selected="true"]';
    sectionRef.current
      ?.querySelector<HTMLElement>(`[data-slot="requests-toolbar"] ${tab}`)
      ?.focus();
  };
  const clearFilters = () => {
    setStatus(undefined);
    setPage(1);
    focusStatusTab("first");
  };
  const tableSort: DataTableSort = { id: sort, desc };

  let emptyState: JSX.Element;
  if (outOfRange) {
    emptyState = (
      <EmptyState
        action={
          <Button
            onClick={() => {
              setPage(1);
              focusStatusTab("selected");
            }}
            size="sm"
            variant="secondary"
          >
            {tr("outOfRange.action")}
          </Button>
        }
        description={tr("outOfRange.body")}
        icon={InboxIcon}
        title={tr("outOfRange.title")}
        variant="compact"
      />
    );
  } else if (filtered) {
    emptyState = (
      <EmptyState
        action={
          <Button onClick={clearFilters} size="sm" variant="secondary">
            {tr("common:actions.clearFilters")}
          </Button>
        }
        icon={SearchXIcon}
        title={tr("common:state.noMatches")}
        variant="compact"
      />
    );
  } else {
    emptyState = (
      <EmptyState
        description={t("requests.emptyBody")}
        icon={InboxIcon}
        title={t("requests.emptyTitle")}
        variant="compact"
      />
    );
  }

  const fatalError = isError && !hasData;
  const showFilters = (!hasData && !fatalError) || total > 0 || filtered || query.isPlaceholderData;
  const showPager = hasData && total > PAGE_SIZES[0] && !outOfRange && !fatalError;

  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-0 scroll-mt-20 flex-col gap-4"
      id="user-requests"
      ref={sectionRef}
    >
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
        <h2 className="font-semibold text-heading/6" id={headingId}>
          {t("requests.title")}
        </h2>
        <p className="text-muted-foreground text-sm">{t("requests.description")}</p>
      </div>
      <DataTableCard
        className="@container/requests"
        toolbar={
          showFilters ? (
            <RequestsToolbar
              counts={counts}
              countsLoading={!hasData && query.isPending}
              desc={desc}
              onPageSizeChange={(next) => {
                if ((PAGE_SIZES as readonly number[]).includes(next)) {
                  setPageSize(next);
                  setPage(1);
                }
              }}
              onSortChange={changeSort}
              onStatusChange={(next) => {
                if (next !== "refused") setStatus(next);
                setPage(1);
              }}
              pageSize={shownSize}
              searchable={false}
              sort={sort}
              sorts={USER_REQUEST_SORTS}
              status={status}
            />
          ) : undefined
        }
      >
        {fatalError ? (
          <ErrorState
            error={error}
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
            title={tr("loadError")}
          />
        ) : (
          <div className={cn("transition-opacity", query.isPlaceholderData && "opacity-60")}>
            <DataTable<RequestRecord>
              caption={t("requests.caption")}
              cardLayout="divided"
              refreshKey={query.dataUpdatedAt}
              cardsBelow="4xl"
              columns={columns}
              data={rows}
              defaultSortDesc={defaultSortDesc}
              emptyState={emptyState}
              filtered={filtered}
              getRowId={rowId}
              loading={!hasData && query.isPending}
              onRowClick={openRow}
              onSortChange={(next) => {
                changeSort(next.id, next.desc);
              }}
              pageSize={shownSize}
              rowDescription={requestSummary}
              rowLabel={(row) => tr("detail.open", { time: formatDateTime(row.ts, lang) })}
              renderCard={renderCard}
              sort={tableSort}
            />
          </div>
        )}
      </DataTableCard>
      {showPager ? (
        <div className="flex flex-col gap-2">
          <DataTablePagination
            onPageChange={setPage}
            page={shownPage}
            pageSize={shownSize}
            total={Math.min(total, MAX_PAGED_ROWS)}
          />
          {total > MAX_PAGED_ROWS ? (
            <p className="text-muted-foreground text-xs/normal">
              {t("requests.pagingCap", { max: formatNumber(MAX_PAGED_ROWS, lang) })}
            </p>
          ) : null}
        </div>
      ) : null}
      <SteppedRequestSheet
        {...HOLDER_VIEW}
        actions={false}
        getKey={rowId}
        ref={sheet}
        rows={rows}
      />
    </section>
  );
});
