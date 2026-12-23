import { queryOptions } from "@tanstack/react-query";
import { apiRequest } from "./client";
import { queryKeys } from "./query-keys";

type DuplicateReason = "refresh_token" | "api_key" | "user_id" | "email";

export interface DuplicateAccount {
  id: string;
  email: string;
  nickname: string;
  authMethod: string;
  provider: string;
  region: string;
  enabled: boolean;
  healthy: boolean;
  banStatus: string;
  banReason: string;
  silent: boolean;
  lastRefresh: number;
  expiresAt: number;
  lastUsed: number;
  requestCount: number;
  errorCount: number;
}

export interface DuplicateGroup {
  reasons: DuplicateReason[];
  suggestedKeepId: string;
  accounts: DuplicateAccount[];
}

interface DuplicatesResponse {
  duplicateCount: number;
  groups: DuplicateGroup[];
}

interface MergeDuplicatesRequest {
  keepId: string;
  ids: string[];
}

interface MergeDuplicatesResponse {
  success: true;
  keptId: string;
  removed: string[];
  requestsMoved: number;
}

function listDuplicates(): Promise<DuplicatesResponse> {
  return apiRequest<DuplicatesResponse>("/accounts/duplicates").then((res) => ({
    duplicateCount: res.duplicateCount ?? 0,
    groups: res.groups ?? [],
  }));
}

export function duplicatesQuery() {
  return queryOptions({
    queryKey: queryKeys.accounts.duplicates(),
    queryFn: listDuplicates,
  });
}

export function mergeDuplicates(req: MergeDuplicatesRequest): Promise<MergeDuplicatesResponse> {
  return apiRequest("/accounts/duplicates/merge", { method: "POST", body: req });
}
