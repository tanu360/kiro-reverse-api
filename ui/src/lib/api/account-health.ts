import { queryOptions } from "@tanstack/react-query";
import { apiRequest } from "./client";
import { queryKeys } from "./query-keys";
import type { SuccessResponse } from "./types";

export interface SelfHealState {
  lastHealAt: number;
  rounds: number;
  halted: boolean;
  haltedAt: number;
  lastHealed: number;
}

export interface AccountHealth {
  enabled: boolean;
  minIntervalSec: number;
  maxRounds: number;
  state: SelfHealState;
}

interface AccountHealthPatch {
  enabled?: boolean;
  minIntervalSec?: number;
  maxRounds?: number;
}

export const SELF_HEAL_INTERVAL_MIN = 30;
export const SELF_HEAL_INTERVAL_MAX = 86_400;
export const SELF_HEAL_ROUNDS_MAX = 100;

export const accountHealthKey = [...queryKeys.settings.all, "account-health"] as const;

function getAccountHealth(): Promise<AccountHealth> {
  return apiRequest("/account-health");
}

export function accountHealthQuery() {
  return queryOptions({ queryKey: accountHealthKey, queryFn: getAccountHealth });
}

export function updateAccountHealth(patch: AccountHealthPatch): Promise<SuccessResponse> {
  return apiRequest("/account-health", { method: "POST", body: patch });
}

export function resumeAccountHealth(): Promise<SuccessResponse> {
  return apiRequest("/account-health/resume", { method: "POST" });
}
