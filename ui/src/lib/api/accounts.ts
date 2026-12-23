import { keepPreviousData, type QueryClient, queryOptions } from "@tanstack/react-query";
import { apiRequest } from "./client";
import { isApiError } from "./errors";
import { queryKeys } from "./query-keys";
import type {
  Account,
  AccountCacheUsageResponse,
  AccountForecastResponse,
  AccountFull,
  AccountListParams,
  AccountModelsCachedResponse,
  AccountModelsResponse,
  AccountProfilesResponse,
  AccountRef,
  AccountsPage,
  AccountsPageParams,
  BatchAccountsRequest,
  BatchAccountsResponse,
  ExportData,
  OverageResponse,
  RefreshAccountModelsResponse,
  RefreshAccountResponse,
  RefreshAllModelsResponse,
  SetAccountProfileResponse,
  SuccessResponse,
  TestAccountRequest,
  TestAccountResponse,
  UpdateAccountRequest,
} from "./types";

const accountPath = (id: string, suffix = "") => `/accounts/${encodeURIComponent(id)}${suffix}`;

function listAccounts(): Promise<Account[]> {
  return apiRequest<Account[] | null>("/accounts").then((list) => list ?? []);
}

/** Every account. The accounts list reads a page at a time (accountsPageQuery). */
export function accountsQuery() {
  return queryOptions({
    queryKey: queryKeys.accounts.list(),
    queryFn: listAccounts,
  });
}

export function accountsPageQuery(params: AccountsPageParams) {
  return queryOptions({
    queryKey: queryKeys.accounts.page(params),
    // The signal lets TanStack cancel a page nobody waits for any more (typing a search).
    queryFn: ({ signal }) =>
      apiRequest<AccountsPage>("/accounts/page", { signal, query: { ...params } }),
    placeholderData: keepPreviousData,
  });
}

/** Every account a view matches, on all its pages; without params, every account. */
export function accountRefsQuery(params: AccountListParams = {}) {
  return queryOptions({
    queryKey: queryKeys.accounts.refs(params),
    queryFn: ({ signal }) =>
      apiRequest<AccountRef[]>("/accounts/refs", { signal, query: { ...params } }),
  });
}

/** One account; null once it is gone. */
export function accountQuery(id: string) {
  return queryOptions({
    queryKey: queryKeys.accounts.one(id),
    queryFn: ({ signal }) =>
      apiRequest<Account>(accountPath(id), { signal }).catch((error: unknown) => {
        if (isApiError(error) && error.status === 404) return null;
        throw error;
      }),
  });
}

/** The newest copy of an account that a list or page in the cache holds. */
export function cachedAccount(
  queryClient: QueryClient,
  id: string,
): { account: Account; updatedAt: number } | undefined {
  const pages = queryClient.getQueriesData<AccountsPage>({ queryKey: queryKeys.accounts.pages() });
  const lists = [
    ...pages.map(([key, page]) => ({ key, accounts: page?.accounts })),
    {
      key: queryKeys.accounts.list(),
      accounts: queryClient.getQueryData<Account[]>(queryKeys.accounts.list()),
    },
  ];
  let newest: { account: Account; updatedAt: number } | undefined;
  for (const { key, accounts } of lists) {
    const account = accounts?.find((item) => item.id === id);
    const updatedAt = queryClient.getQueryState(key)?.dataUpdatedAt ?? 0;
    if (account && (!newest || updatedAt > newest.updatedAt)) newest = { account, updatedAt };
  }
  return newest;
}

/** Changes one account wherever the cache holds it: the full list, the pages and its own entry. */
export function updateCachedAccount(
  queryClient: QueryClient,
  id: string,
  next: (account: Account) => Account,
): void {
  const inList = (accounts: Account[]) =>
    accounts.map((account) => (account.id === id ? next(account) : account));
  queryClient.setQueryData<Account[]>(queryKeys.accounts.list(), (list) => list && inList(list));
  queryClient.setQueriesData<AccountsPage>(
    { queryKey: queryKeys.accounts.pages() },
    (page) => page && { ...page, accounts: inList(page.accounts) },
  );
  queryClient.setQueryData<Account | null>(
    queryKeys.accounts.one(id),
    (account) => account && next(account),
  );
}

/**
 * Every account's credit forecast from its last 7 days of spend. Under ["accounts"], so an
 * accounts_changed event refetches it; the spend itself moves slowly, so it is kept a minute.
 */
export function accountForecastQuery() {
  return queryOptions({
    queryKey: queryKeys.accounts.forecast(),
    queryFn: () => apiRequest<AccountForecastResponse>("/accounts/forecast"),
    staleTime: 60_000,
  });
}

/** Every account's cache reads over its lifetime input. The rate moves slowly, so it is kept a minute. */
export function accountCacheUsageQuery() {
  return queryOptions({
    queryKey: queryKeys.accounts.cacheUsage(),
    queryFn: () => apiRequest<AccountCacheUsageResponse>("/accounts/cache-usage"),
    staleTime: 60_000,
  });
}

export function updateAccount(id: string, patch: UpdateAccountRequest): Promise<SuccessResponse> {
  return apiRequest(accountPath(id), { method: "PUT", body: patch });
}

export function deleteAccount(id: string): Promise<SuccessResponse> {
  return apiRequest(accountPath(id), { method: "DELETE" });
}

/**
 * Every action answers with per-id `results`. refresh and refreshModels run 8 accounts at a
 * time on the server; unknown ids count as failed with status "not_found".
 */
export function batchAccounts(req: BatchAccountsRequest): Promise<BatchAccountsResponse> {
  return apiRequest("/accounts/batch", { method: "POST", body: req });
}

export function refreshAccount(id: string): Promise<RefreshAccountResponse> {
  return apiRequest(accountPath(id, "/refresh"), { method: "POST" });
}

export function testAccount(id: string, req: TestAccountRequest): Promise<TestAccountResponse> {
  return apiRequest(accountPath(id, "/test"), { method: "POST", body: req });
}

/** Live list from AWS. No query options: features call it on demand. */
export function getAccountModels(id: string): Promise<AccountModelsResponse> {
  return apiRequest<AccountModelsResponse>(accountPath(id, "/models")).then((res) => ({
    ...res,
    models: res.models ?? [],
  }));
}

export function getAccountModelsCached(id: string): Promise<AccountModelsCachedResponse> {
  return apiRequest<AccountModelsCachedResponse>(accountPath(id, "/models/cached")).then((res) => ({
    ...res,
    models: res.models ?? [],
  }));
}

export function refreshAccountModels(id: string): Promise<RefreshAccountModelsResponse> {
  return apiRequest(accountPath(id, "/models/refresh"), { method: "POST" });
}

/** `refreshed` and `failed` count accounts; `models` is the cached model count. */
export function refreshAllModels(): Promise<RefreshAllModelsResponse> {
  return apiRequest("/accounts/models/refresh", { method: "POST" });
}

export function getAccountOverage(id: string): Promise<OverageResponse> {
  return apiRequest(accountPath(id, "/overage"));
}

export function setAccountOverage(id: string, enabled: boolean): Promise<OverageResponse> {
  return apiRequest(accountPath(id, "/overage"), { method: "POST", body: { enabled } });
}

/** Discovers Kiro profiles upstream. No query options: features call it on demand. */
export function getAccountProfiles(id: string): Promise<AccountProfilesResponse> {
  return apiRequest<AccountProfilesResponse>(accountPath(id, "/profiles")).then((res) => ({
    ...res,
    profiles: res.profiles ?? [],
  }));
}

/** An empty profileArn unpins the account. */
export function setAccountProfile(
  id: string,
  profileArn: string,
): Promise<SetAccountProfileResponse> {
  return apiRequest(accountPath(id, "/profile"), { method: "POST", body: { profileArn } });
}

/** Full secrets. Never cache. */
export function getAccountFull(id: string): Promise<AccountFull> {
  return apiRequest(accountPath(id, "/full"));
}

/** POST /export { ids }. The server exports every account for an empty list; callers guard it. */
export function exportAccounts(ids: string[]): Promise<ExportData> {
  return apiRequest("/export", { method: "POST", body: { ids } });
}
