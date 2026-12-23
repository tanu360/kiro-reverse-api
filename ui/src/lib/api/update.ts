import { queryOptions } from "@tanstack/react-query";
import type { TFunction } from "@/lib/i18n";
import { apiRequest } from "./client";
import { queryKeys } from "./query-keys";
import { withDetail } from "./server-errors";
import { getVersion } from "./system";

type UpdateState = "idle" | "downloading" | "ready" | "restarting" | "error";

type UpdateUnsupportedReason = "container" | "platform" | "not_writable";

export interface UpdateStatus {
  state: UpdateState;
  supported: boolean;
  reason?: UpdateUnsupportedReason;
  path?: string;
  version?: string;
  progress?: number;
  downloaded?: number;
  total?: number;
  error?: string;
  errorCode?: string;
  errorDetail?: string;
  installed?: string;
}

const UPDATE_STATES: readonly UpdateState[] = [
  "idle",
  "downloading",
  "ready",
  "restarting",
  "error",
];
const REASONS: readonly UpdateUnsupportedReason[] = ["container", "platform", "not_writable"];

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

function byteCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : undefined;
}

export function normalizeUpdateStatus(
  res: Partial<Record<keyof UpdateStatus, unknown>>,
): UpdateStatus {
  const state = UPDATE_STATES.includes(res.state as UpdateState)
    ? (res.state as UpdateState)
    : "error";
  return {
    state,
    supported: res.supported === true,
    reason: REASONS.includes(res.reason as UpdateUnsupportedReason)
      ? (res.reason as UpdateUnsupportedReason)
      : undefined,
    path: optionalString(res.path),
    version: optionalString(res.version),
    progress:
      typeof res.progress === "number" && Number.isFinite(res.progress)
        ? Math.min(100, Math.max(0, Math.round(res.progress)))
        : undefined,
    downloaded: byteCount(res.downloaded),
    total: byteCount(res.total),
    error: optionalString(res.error),
    errorCode: optionalString(res.errorCode),
    errorDetail: optionalString(res.errorDetail),
    installed: optionalString(res.installed),
  };
}

const UPDATE_ERROR_KEYS: Readonly<Record<string, string>> = {
  download_failed: "errors:updateError.downloadFailed",
  not_published: "errors:updateError.notPublished",
  no_checksum: "errors:updateError.noChecksum",
  checksum_mismatch: "errors:updateError.checksumMismatch",
  too_large: "errors:updateError.tooLarge",
  archive_invalid: "errors:updateError.archiveInvalid",
  write_failed: "errors:updateError.writeFailed",
  swap_failed: "errors:updateError.swapFailed",
  rollback_failed: "errors:updateError.rollbackFailed",
};

export function updateErrorText(
  status: Pick<UpdateStatus, "error" | "errorCode" | "errorDetail" | "version">,
  t: TFunction,
): string | undefined {
  const key = status.errorCode ? UPDATE_ERROR_KEYS[status.errorCode] : undefined;
  if (!key) return status.error;
  if (status.errorCode === "rollback_failed") return t(key, { path: status.errorDetail ?? "" });
  return withDetail(t(key, { version: status.version ?? "" }), status.errorDetail, t);
}

async function getUpdateStatus(): Promise<UpdateStatus> {
  return normalizeUpdateStatus(await apiRequest("/update"));
}

export function updateMoving(status: UpdateStatus | undefined): boolean {
  return status?.state === "downloading" || status?.state === "restarting";
}

export function updateStatusQuery(enabled: boolean) {
  return queryOptions({
    queryKey: queryKeys.update,
    queryFn: getUpdateStatus,
    enabled,
    // Older servers answer 404 here: they cannot self-update, so do not retry.
    retry: false,
    refetchInterval: (query) => (updateMoving(query.state.data) ? 1000 : false),
  });
}

export async function startUpdate(version: string): Promise<UpdateStatus> {
  return normalizeUpdateStatus(await apiRequest("/update", { method: "POST", body: { version } }));
}

async function restartForUpdate(): Promise<UpdateStatus> {
  return normalizeUpdateStatus(await apiRequest("/update/restart", { method: "POST" }));
}

// Wait for the server's version, not `target`: a failed later download keeps the earlier one.
export async function restartAndWait(
  target: string,
  options?: Parameters<typeof waitForVersion>[1],
): Promise<void> {
  const status = await restartForUpdate();
  await waitForVersion(status.version ?? target, options);
}

const RESTART_TIMEOUT_MS = 120_000;
const RESTART_POLL_MS = 1000;

export async function waitForVersion(
  version: string,
  { timeoutMs = RESTART_TIMEOUT_MS, pollMs = RESTART_POLL_MS } = {},
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const want = version.replace(/^v/i, "");
  while (Date.now() < deadline) {
    try {
      const running = await getVersion();
      if (running.version.replace(/^v/i, "") === want) return;
    } catch {
      // Requests fail while the server restarts; keep polling.
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  throw new Error("timeout");
}
