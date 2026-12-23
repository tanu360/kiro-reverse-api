import { queryOptions } from "@tanstack/react-query";
import { apiRequest } from "./client";
import { queryKeys } from "./query-keys";
import type { SuccessResponse } from "./types";

export interface LogRetention {
  days: number;
  defaultDays: number;
  maxDays: number;
  lastRunAt: number;
  lastPrunedRequests: number;
  lastPrunedErrors: number;
  archivedRequests: number;
  oldestRequestTs: number;
}

export interface LogRetentionUpdate {
  days: number;
}

function getLogRetention(): Promise<LogRetention> {
  return apiRequest("/log-retention");
}

export function logRetentionQuery() {
  return queryOptions({ queryKey: queryKeys.settings.logRetention(), queryFn: getLogRetention });
}

export function updateLogRetention(body: LogRetentionUpdate): Promise<SuccessResponse> {
  return apiRequest("/log-retention", { method: "POST", body });
}
