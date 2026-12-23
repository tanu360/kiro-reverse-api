import { queryOptions } from "@tanstack/react-query";
import type { TFunction } from "@/lib/i18n";
import { apiRequest } from "./client";
import { queryKeys } from "./query-keys";
import { withDetail } from "./server-errors";

type TunnelState =
  | "off"
  | "downloading"
  | "starting"
  | "needs-login"
  | "needs-approval"
  | "needs-funnel"
  | "running"
  | "error";

export interface TunnelStatus {
  enabled: boolean;
  hostname: string;
  defaultHostname: string;
  state: TunnelState;
  progress?: number;
  downloaded?: number;
  total?: number;
  url?: string;
  authURL?: string;
  enableURL?: string;
  adminURL?: string;
  error?: string;
  errorCode?: string;
  errorDetail?: string;
  keyExpiry?: string;
  machineURL?: string;
  publishing?: boolean;
  signedIn: boolean;
  fallbackHelper: boolean;
  twoFactor: boolean;
  apiKeys: boolean;
  viaLink: boolean;
}

export const TUNNEL_HOSTNAME = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
export const TUNNEL_HOSTNAME_MAX = 63;

const TUNNEL_STATES: readonly TunnelState[] = [
  "off",
  "downloading",
  "starting",
  "needs-login",
  "needs-approval",
  "needs-funnel",
  "running",
  "error",
];

const WAITING: ReadonlySet<TunnelState> = new Set([
  "downloading",
  "starting",
  "needs-login",
  "needs-approval",
  "needs-funnel",
]);

function tunnelWaiting(status: TunnelStatus): boolean {
  return WAITING.has(status.state) || (status.state === "running" && !status.url);
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

function dateString(value: unknown): string | undefined {
  const text = optionalString(value);
  return text && Number.isFinite(Date.parse(text)) ? text : undefined;
}

function httpsURL(value: unknown): string | undefined {
  const text = optionalString(value);
  return text?.startsWith("https://") ? text : undefined;
}

function byteCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : undefined;
}

function normalize(res: Partial<Record<keyof TunnelStatus, unknown>>): TunnelStatus {
  const defaultHostname = optionalString(res.defaultHostname) ?? "kiro-proxy";
  const state = TUNNEL_STATES.includes(res.state as TunnelState)
    ? (res.state as TunnelState)
    : "error";
  return {
    enabled: res.enabled === true,
    hostname: optionalString(res.hostname) ?? defaultHostname,
    defaultHostname,
    state,
    progress:
      typeof res.progress === "number" && Number.isFinite(res.progress)
        ? Math.min(100, Math.max(0, Math.round(res.progress)))
        : undefined,
    downloaded: byteCount(res.downloaded),
    total: byteCount(res.total),
    url: optionalString(res.url),
    authURL: optionalString(res.authURL),
    enableURL: optionalString(res.enableURL),
    adminURL: optionalString(res.adminURL),
    error: optionalString(res.error),
    errorCode: optionalString(res.errorCode),
    errorDetail: optionalString(res.errorDetail),
    keyExpiry: dateString(res.keyExpiry),
    machineURL: httpsURL(res.machineURL),
    publishing: res.publishing === true,
    signedIn: res.signedIn === true,
    fallbackHelper: res.fallbackHelper === true,
    twoFactor: res.twoFactor === true,
    apiKeys: res.apiKeys === true,
    viaLink: res.viaLink === true,
  };
}

const TUNNEL_ERROR_KEYS: Readonly<Record<string, string>> = {
  helper_stopped: "errors:tunnelError.helperStopped",
  helper_download_failed: "errors:tunnelError.helperDownloadFailed",
  helper_start_failed: "errors:tunnelError.helperStartFailed",
  helper_mismatch: "errors:tunnelError.helperMismatch",
  listener_failed: "errors:tunnelError.listenerFailed",
  helper_error: "errors:tunnelError.helperError",
};

export function tunnelErrorText(
  status: Pick<TunnelStatus, "error" | "errorCode" | "errorDetail">,
  t: TFunction,
): string | undefined {
  const key = status.errorCode ? TUNNEL_ERROR_KEYS[status.errorCode] : undefined;
  return key ? withDetail(t(key), status.errorDetail, t) : status.error;
}

async function getTunnel(): Promise<TunnelStatus> {
  return normalize(await apiRequest("/tunnel"));
}

export function tunnelQuery() {
  return queryOptions({
    queryKey: queryKeys.settings.tunnel(),
    queryFn: getTunnel,
    refetchInterval: (query) =>
      query.state.data && tunnelWaiting(query.state.data) ? 2000 : false,
  });
}

export async function updateTunnel(body: {
  enabled?: boolean;
  hostname?: string;
}): Promise<TunnelStatus> {
  return normalize(await apiRequest("/tunnel", { method: "POST", body }));
}

export async function logoutTunnel(): Promise<TunnelStatus> {
  return normalize(await apiRequest("/tunnel/logout", { method: "POST" }));
}
