import { queryOptions } from "@tanstack/react-query";
import { apiRequest } from "./client";
import { queryKeys } from "./query-keys";
import type { SuccessResponse } from "./types";

type PoolProxyStatus = "unknown" | "ok" | "failed";

export type PoolProxyState = "healthy" | "unknown" | "unhealthy" | "auto_disabled" | "off";

export interface PoolProxyHealth {
  status: PoolProxyStatus;
  failures?: number;
  checkedAt?: number;
  failedAt?: number;
  latencyMs?: number;
  lastError?: string;
  errorCode?: string;
  errorStatus?: number;
}

export interface PoolProxy {
  id: string;
  label?: string;
  url: string;
  username?: string;
  hasPassword: boolean;
  createdAt?: number;
  enabled: boolean;
  state: PoolProxyState;
  accounts: number;
  health: PoolProxyHealth;
}

export interface DetectedProxy {
  id: string;
  url: string;
  username?: string;
  hasPassword: boolean;
  global: boolean;
  accountIds: string[];
  inPool: boolean;
  canAdopt: boolean;
  state: PoolProxyState;
  health: PoolProxyHealth;
}

export interface ProxyPoolCounts {
  healthy: number;
  unhealthy: number;
  autoDisabled: number;
  off: number;
  unknown: number;
}

export type ProxyPoolMode = "on" | "off";

export interface ProxyPoolView {
  mode: ProxyPoolMode;
  directFallback: boolean;
  checkIntervalMin: number;
  maxFailures: number;
  proxies: PoolProxy[];
  detected: DetectedProxy[];
  counts: ProxyPoolCounts;
  assignments: Record<string, string>;
}

export interface ProxyPoolSettingsPatch {
  mode?: ProxyPoolMode;
  directFallback?: boolean;
  checkIntervalMin?: number;
}

export interface PoolProxyInput {
  label?: string;
  url?: string;
  username?: string;
  password?: string;
  enabled?: boolean;
}

function getProxyPool(): Promise<ProxyPoolView> {
  return apiRequest("/proxy-pool");
}

export function proxyPoolQuery() {
  return queryOptions({ queryKey: queryKeys.settings.proxyPool(), queryFn: getProxyPool });
}

const proxyPath = (id: string, suffix = "") =>
  `/proxy-pool/proxies/${encodeURIComponent(id)}${suffix}`;

export function updateProxyPoolSettings(body: ProxyPoolSettingsPatch): Promise<ProxyPoolView> {
  return apiRequest("/proxy-pool/settings", { method: "PUT", body });
}

export function addPoolProxy(body: PoolProxyInput): Promise<{ proxy: PoolProxy }> {
  return apiRequest("/proxy-pool/proxies", { method: "POST", body });
}

export function updatePoolProxy(id: string, body: PoolProxyInput): Promise<{ proxy: PoolProxy }> {
  return apiRequest(proxyPath(id), { method: "PUT", body });
}

export function removePoolProxy(id: string): Promise<SuccessResponse> {
  return apiRequest(proxyPath(id), { method: "DELETE" });
}

export function checkPoolProxy(id: string): Promise<{ proxy: PoolProxy }> {
  return apiRequest(proxyPath(id, "/check"), { method: "POST" });
}

export function setPoolProxyEnabled(id: string, enabled: boolean): Promise<{ proxy: PoolProxy }> {
  return apiRequest(proxyPath(id), { method: "PUT", body: { enabled } });
}

export async function checkAllPoolProxies(): Promise<{ view: ProxyPoolView; finished: boolean }> {
  const { finished, ...view } = await apiRequest<ProxyPoolView & { finished: boolean }>(
    "/proxy-pool/check",
    { method: "POST" },
  );
  return { view, finished };
}

const detectedPath = (id: string, suffix: string) =>
  `/proxy-pool/detected/${encodeURIComponent(id)}${suffix}`;

export function checkDetectedProxy(id: string): Promise<{ detected: DetectedProxy }> {
  return apiRequest(detectedPath(id, "/check"), { method: "POST" });
}

export function adoptDetectedProxy(id: string): Promise<{ proxy: PoolProxy }> {
  return apiRequest(detectedPath(id, "/adopt"), { method: "POST" });
}
