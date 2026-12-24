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
  ModelInfo,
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

export function accountsQuery() {
  return queryOptions({
    queryKey: queryKeys.accounts.list(),
    queryFn: listAccounts,
  });
}

export function accountsPageQuery(params: AccountsPageParams) {
  return queryOptions({
    queryKey: queryKeys.accounts.page(params),
    queryFn: ({ signal }) =>
      apiRequest<AccountsPage>("/accounts/page", { signal, query: { ...params } }),
    placeholderData: keepPreviousData,
  });
}

export function accountRefsQuery(params: AccountListParams = {}) {
  return queryOptions({
    queryKey: queryKeys.accounts.refs(params),
    queryFn: ({ signal }) =>
      apiRequest<AccountRef[]>("/accounts/refs", { signal, query: { ...params } }),
  });
}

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

export function accountForecastQuery() {
  return queryOptions({
    queryKey: queryKeys.accounts.forecast(),
    queryFn: () => apiRequest<AccountForecastResponse>("/accounts/forecast"),
    staleTime: 60_000,
  });
}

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

export function batchAccounts(req: BatchAccountsRequest): Promise<BatchAccountsResponse> {
  return apiRequest("/accounts/batch", { method: "POST", body: req });
}

export function refreshAccount(id: string): Promise<RefreshAccountResponse> {
  return apiRequest(accountPath(id, "/refresh"), { method: "POST" });
}

export function testAccount(id: string, req: TestAccountRequest): Promise<TestAccountResponse> {
  return apiRequest(accountPath(id, "/test"), { method: "POST", body: req });
}

export function getAccountModels(id: string): Promise<AccountModelsResponse> {
  return apiRequest<Omit<AccountModelsResponse, "models"> & { models: ModelInfo[] | null }>(
    accountPath(id, "/models"),
  ).then((res) => ({ ...res, models: res.models ?? [] }));
}

export function getAccountModelsCached(id: string): Promise<AccountModelsCachedResponse> {
  return apiRequest(accountPath(id, "/models/cached"));
}

// A new account's list fills in the background after it is added; until then Kiro is asked.
export async function getAccountModelIds(id: string): Promise<string[]> {
  const cached = await getAccountModelsCached(id);
  if (cached.models.length > 0) return cached.models;
  const live = await getAccountModels(id);
  return live.models.map((model) => model.modelId);
}

export function refreshAccountModels(id: string): Promise<RefreshAccountModelsResponse> {
  return apiRequest(accountPath(id, "/models/refresh"), { method: "POST" });
}

export function refreshAllModels(): Promise<RefreshAllModelsResponse> {
  return apiRequest("/accounts/models/refresh", { method: "POST" });
}

export function getAccountOverage(id: string): Promise<OverageResponse> {
  return apiRequest(accountPath(id, "/overage"));
}

export function setAccountOverage(id: string, enabled: boolean): Promise<OverageResponse> {
  return apiRequest(accountPath(id, "/overage"), { method: "POST", body: { enabled } });
}

export function getAccountProfiles(id: string): Promise<AccountProfilesResponse> {
  return apiRequest(accountPath(id, "/profiles"));
}

export function setAccountProfile(
  id: string,
  profileArn: string,
): Promise<SetAccountProfileResponse> {
  return apiRequest(accountPath(id, "/profile"), { method: "POST", body: { profileArn } });
}

// Full secrets: never cache.
export function getAccountFull(id: string): Promise<AccountFull> {
  return apiRequest(accountPath(id, "/full"));
}

// The server exports every account for an empty list, so callers must guard it.
export function exportAccounts(ids: string[]): Promise<ExportData> {
  return apiRequest("/export", { method: "POST", body: { ids } });
}
