import { queryOptions, useQuery } from "@tanstack/react-query";
import { useCallback } from "react";
import { apiRequest } from "./client";
import { queryKeys } from "./query-keys";

interface AccountActivity {
  today: number;
  rpm: number;
  atLimit: boolean;
  cooldownUntil?: number;
}

export interface AccountActivityResponse {
  nowUnix: number;
  dayStartUnix: number;
  rpmLimit: number;
  accounts: Record<string, AccountActivity>;
}

export interface AccountActivityView extends AccountActivity {
  rpmLimit: number;
  cooldownSeconds: number;
}

const ACCOUNT_ACTIVITY_POLL_MS = 5000;

const IDLE: AccountActivity = { today: 0, rpm: 0, atLimit: false };

function getAccountActivity(): Promise<AccountActivityResponse> {
  return apiRequest("/observe/account-activity");
}

function accountActivityQuery() {
  return queryOptions({
    queryKey: queryKeys.observe.accountActivity(),
    queryFn: getAccountActivity,
    refetchInterval: ACCOUNT_ACTIVITY_POLL_MS,
    meta: { liveRefresh: false },
  });
}

export function useAccountActivity(accountId: string) {
  const select = useCallback(
    (data: AccountActivityResponse): AccountActivityView => {
      const activity = data.accounts?.[accountId] ?? IDLE;
      return {
        ...activity,
        rpmLimit: data.rpmLimit ?? 0,
        cooldownSeconds: Math.max(0, (activity.cooldownUntil ?? 0) - (data.nowUnix ?? 0)),
      };
    },
    [accountId],
  );
  return useQuery({ ...accountActivityQuery(), select });
}
