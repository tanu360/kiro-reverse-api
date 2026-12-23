import { queryOptions } from "@tanstack/react-query";
import { apiRequest } from "./client";
import { queryKeys } from "./query-keys";
import type {
  ApiKey,
  ApiKeyCreateRequest,
  ApiKeyCreateResponse,
  ApiKeyDetailResponse,
  ApiKeyListResponse,
  ApiKeyRegenerateResponse,
  ApiKeyResetUsageResponse,
  ApiKeyUpdateRequest,
  ApiKeyUpdateResponse,
  SuccessResponse,
} from "./types";

const keyPath = (id: string, suffix = "") => `/api-keys/${encodeURIComponent(id)}${suffix}`;

async function listApiKeys(): Promise<ApiKey[]> {
  const res = await apiRequest<ApiKeyListResponse>("/api-keys");
  return res.apiKeys ?? [];
}

async function listKeyModels(): Promise<string[]> {
  const res = await apiRequest<{ models?: string[] }>("/models");
  return res.models ?? [];
}

export function keyModelsQuery() {
  return queryOptions({
    queryKey: queryKeys.apiKeys.models(),
    queryFn: listKeyModels,
  });
}

export function apiKeysQuery() {
  return queryOptions({
    queryKey: queryKeys.apiKeys.list(),
    queryFn: listApiKeys,
  });
}

// Full secret: never cache.
export function getApiKey(id: string): Promise<ApiKeyDetailResponse> {
  return apiRequest(keyPath(id));
}

export function createApiKey(req: ApiKeyCreateRequest): Promise<ApiKeyCreateResponse> {
  return apiRequest("/api-keys", { method: "POST", body: req });
}

export function updateApiKey(id: string, req: ApiKeyUpdateRequest): Promise<ApiKeyUpdateResponse> {
  return apiRequest(keyPath(id), { method: "PUT", body: req });
}

export function deleteApiKey(id: string): Promise<SuccessResponse> {
  return apiRequest(keyPath(id), { method: "DELETE" });
}

export function resetApiKeyUsage(id: string): Promise<ApiKeyResetUsageResponse> {
  return apiRequest(keyPath(id, "/reset-usage"), { method: "POST" });
}

export function regenerateApiKey(id: string): Promise<ApiKeyRegenerateResponse> {
  return apiRequest(keyPath(id, "/regenerate"), { method: "POST" });
}
