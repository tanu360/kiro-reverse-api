import { queryOptions } from "@tanstack/react-query";
import { apiRequest } from "./client";
import { ApiError } from "./errors";
import { queryKeys } from "./query-keys";
import type {
  MachineIdResponse,
  RemoteVersionJson,
  StatusResponse,
  VersionResponse,
} from "./types";

export function getStatus(): Promise<StatusResponse> {
  return apiRequest("/status");
}

export function statusQuery() {
  return queryOptions({
    queryKey: queryKeys.status,
    queryFn: getStatus,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
  });
}

export function getVersion(): Promise<VersionResponse> {
  return apiRequest("/version");
}

export function versionQuery() {
  return queryOptions({
    queryKey: queryKeys.version,
    queryFn: getVersion,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export function generateMachineId(): Promise<MachineIdResponse> {
  return apiRequest("/generate-machine-id");
}

export const REMOTE_VERSION_URL =
  "https://raw.githubusercontent.com/tanu360/kiro-reverse-api/main/version.json";

export async function fetchRemoteVersion(): Promise<RemoteVersionJson> {
  let response: Response;
  try {
    response = await fetch(`${REMOTE_VERSION_URL}?t=${String(Date.now())}`, { cache: "no-store" });
  } catch {
    throw new ApiError({ status: 0, serverMessage: "network" });
  }
  if (!response.ok) {
    throw new ApiError({ status: response.status, serverMessage: response.statusText });
  }
  const data: unknown = await response.json().catch(() => null);
  if (
    typeof data !== "object" ||
    data === null ||
    typeof (data as { version?: unknown }).version !== "string"
  ) {
    throw new ApiError({
      status: response.status,
      serverMessage: "invalid version.json",
      body: data,
    });
  }
  const { version, changelog, translations, download } = data as Record<string, unknown>;
  return {
    version: version as string,
    ...(typeof changelog === "string" ? { changelog } : {}),
    ...(typeof translations === "object" && translations !== null
      ? {
          translations: Object.fromEntries(
            Object.entries(translations).filter(([, notes]) => typeof notes === "string"),
          ),
        }
      : {}),
    ...(typeof download === "string" ? { download } : {}),
  };
}

export const RELEASE_API_URL =
  "https://api.github.com/repos/tanu360/kiro-reverse-api/releases/tags";

const RELEASE_CHECKSUMS = "SHA256SUMS.txt";

// version.json changes before release files upload; SHA256SUMS.txt marks the release ready.
export async function fetchReleaseReady(version: string): Promise<boolean> {
  const tag = encodeURIComponent(version.trim().replace(/^v/i, ""));
  let response: Response;
  try {
    response = await fetch(`${RELEASE_API_URL}/${tag}`, { cache: "no-store" });
  } catch {
    throw new ApiError({ status: 0, serverMessage: "network" });
  }
  if (response.status === 404) return false;
  if (!response.ok) {
    throw new ApiError({ status: response.status, serverMessage: response.statusText });
  }
  const data: unknown = await response.json().catch(() => null);
  const assets = (data as { assets?: unknown } | null)?.assets;
  return (
    Array.isArray(assets) &&
    assets.some(
      (asset: { name?: unknown; state?: unknown } | null) =>
        asset?.name === RELEASE_CHECKSUMS && (asset.state ?? "uploaded") === "uploaded",
    )
  );
}

function versionParts(value: string): number[] {
  return value
    .trim()
    .replace(/^v/i, "")
    .split(".")
    .map((part) => {
      const n = Number.parseInt(part, 10);
      return Number.isFinite(n) ? n : 0;
    });
}

export function compareVersions(a: string, b: string): number {
  const left = versionParts(a);
  const right = versionParts(b);
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}
