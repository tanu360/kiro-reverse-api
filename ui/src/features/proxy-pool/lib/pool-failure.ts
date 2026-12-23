import type { TFunction } from "@/lib/i18n";

const FAILURE_KEYS: Record<string, string> = {
  connect: "proxy-pool:failure.connect",
  timeout: "proxy-pool:failure.timeout",
  dns: "proxy-pool:failure.dns",
  tls: "proxy-pool:failure.tls",
  auth: "proxy-pool:failure.auth",
  auth_required: "proxy-pool:failure.authRequired",
  tunnel: "proxy-pool:failure.tunnel",
  socks: "proxy-pool:failure.socks",
};

export function proxyFailureSentence(
  code: string | undefined,
  status: number | undefined,
  t: TFunction,
): string {
  if (code === "tunnel" && status) return t("proxy-pool:failure.tunnelStatus", { status });
  const key = code ? FAILURE_KEYS[code] : undefined;
  return t(key ?? "proxy-pool:failure.unknown");
}
