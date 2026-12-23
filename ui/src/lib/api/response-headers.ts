import { queryOptions } from "@tanstack/react-query";
import { apiRequest } from "./client";
import { queryKeys } from "./query-keys";
import type { SuccessResponse } from "./types";

export interface ResponseHeaderRule {
  name: string;
  value: string;
  enabled: boolean;
}

export interface ResponseHeadersResponse {
  headers: ResponseHeaderRule[];
  variables: string[];
  max: number;
}

interface ResponseHeadersUpdate {
  headers: ResponseHeaderRule[];
}

function getResponseHeaders(): Promise<ResponseHeadersResponse> {
  return apiRequest("/response-headers");
}

export function responseHeadersQuery() {
  return queryOptions({
    queryKey: queryKeys.settings.responseHeaders(),
    queryFn: getResponseHeaders,
  });
}

export function updateResponseHeaders(body: ResponseHeadersUpdate): Promise<SuccessResponse> {
  return apiRequest("/response-headers", { method: "POST", body });
}
