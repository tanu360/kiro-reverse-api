import type { Account, AccountFilterOption, AccountRef, AccountsPage } from "@/lib/api/types";
import { ACCOUNT_STATUSES } from "@/routes/-search";
import { hasTag, tagKey } from "./account-metadata";
import {
  accountStatus,
  authKey,
  inRotation,
  matchesQuery,
  statusGroup,
  subscriptionTier,
} from "./account-model";

// The Go server's accounts list (proxy/account_list.go) over mockDb.

/** The values the list filters on. */
function rowValues(account: Account, nowSec: number, allowOverUsage: boolean) {
  return {
    status: accountStatus(account, nowSec, allowOverUsage),
    plan: subscriptionTier(account.subscriptionType) ?? account.subscriptionType,
    auth: authKey(account),
    region: account.region || "us-east-1",
    enabled: account.enabled ? "on" : "off",
  };
}

type RowValues = ReturnType<typeof rowValues>;

function sortKey(account: Account, values: RowValues, sort: string): string | number | null {
  switch (sort) {
    case "account":
      return (account.email || account.id).toLowerCase();
    case "status":
      return ACCOUNT_STATUSES.indexOf(values.status);
    case "usage":
      if (account.usageLimit > 0) return account.usagePercent;
      return account.trialUsageLimit > 0 ? account.trialUsagePercent : null;
    case "requests":
      return account.requestCount;
    case "lastUsed":
      return account.lastUsed || null;
    case "expiry":
      return account.expiresAt || null;
    default:
      return 0;
  }
}

function matchingAccounts(
  accounts: readonly Account[],
  params: URLSearchParams,
  nowSec: number,
  allowOverUsage: boolean,
): Account[] {
  const status = params.get("status");
  const tag = params.get("tag");
  const sort = params.get("sort") ?? "";
  const direction = params.get("order") === "desc" ? -1 : 1;
  return accounts
    .map((account) => {
      const values = rowValues(account, nowSec, allowOverUsage);
      return { account, values, key: sortKey(account, values, sort) };
    })
    .filter(({ account, values }) => {
      if (status === "attention" && statusGroup(values.status) !== "attention") return false;
      if (status && status !== "attention" && values.status !== status) return false;
      if (tag && !hasTag(account, tag)) return false;
      return (
        (["plan", "auth", "region", "enabled"] as const).every((name) => {
          const wanted = params.get(name);
          return !wanted || values[name] === wanted;
        }) && matchesQuery(account, params.get("search") ?? "")
      );
    })
    .sort((a, b) => {
      if (a.key === null || b.key === null) return Number(a.key === null) - Number(b.key === null);
      return a.key < b.key ? -direction : a.key > b.key ? direction : 0;
    })
    .map(({ account }) => account);
}

function filterValues(
  accounts: readonly Account[],
  nowSec: number,
  allowOverUsage: boolean,
): AccountsPage["filters"] {
  const filters: AccountsPage["filters"] = {
    status: [],
    plan: [],
    auth: [],
    region: [],
    enabled: [],
    tag: [],
  };
  const count = (list: AccountFilterOption[], value: string, label: string) => {
    const option = list.find((item) => item.value === value);
    if (option) option.count++;
    else list.push({ value, label, count: 1 });
  };
  for (const account of accounts) {
    const values = rowValues(account, nowSec, allowOverUsage);
    count(filters.status, values.status, values.status);
    count(filters.plan, values.plan, account.subscriptionTitle || account.subscriptionType);
    count(filters.auth, values.auth, account.provider || account.authMethod);
    count(filters.region, values.region, values.region);
    count(filters.enabled, values.enabled, values.enabled);
    for (const tag of account.tags) count(filters.tag, tagKey(tag), tag);
  }
  return filters;
}

const positive = (value: string | null, fallback: number) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

/** GET /accounts/page */
export function accountsPage(
  accounts: readonly Account[],
  params: URLSearchParams,
  nowSec: number,
  allowOverUsage: boolean,
): AccountsPage {
  const matching = matchingAccounts(accounts, params, nowSec, allowOverUsage);
  const pageSize = Math.min(positive(params.get("pageSize"), 25), 200);
  const pages = Math.max(1, Math.ceil(matching.length / pageSize));
  const page = Math.min(positive(params.get("page"), 1), pages);
  return {
    accounts: matching.slice((page - 1) * pageSize, page * pageSize),
    total: matching.length,
    page,
    pageSize,
    allAccounts: accounts.length,
    inRotation: accounts.filter(inRotation).length,
    filters: filterValues(accounts, nowSec, allowOverUsage),
  };
}

/** GET /accounts/refs */
export function accountRefs(
  accounts: readonly Account[],
  params: URLSearchParams,
  nowSec: number,
  allowOverUsage: boolean,
): AccountRef[] {
  return matchingAccounts(accounts, params, nowSec, allowOverUsage).map(
    ({ id, email, banStatus }) => ({ id, email, banStatus }),
  );
}
