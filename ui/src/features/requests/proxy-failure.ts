import { proxyFailureSentence } from "@/features/proxy-pool/lib/pool-failure";
import type { RequestAttemptProxy, RequestRecord } from "@/lib/api/types";
import type { TFunction } from "@/lib/i18n";

const SOURCE_KEYS: Record<string, string> = {
  account: "attempts.proxy.account",
  global: "attempts.proxy.global",
  pool: "attempts.proxy.pool",
};

export function attemptProxyText(proxy: RequestAttemptProxy, t: TFunction): string {
  if (proxy.code === "no_healthy") return t("attempts.proxy.noHealthy");
  const where = t((proxy.source && SOURCE_KEYS[proxy.source]) || "attempts.proxy.unknown");
  return t("common:text.joinSentences", {
    first: where,
    second: proxyFailureSentence(proxy.code, proxy.status, t),
  });
}

export function requestProxyText(
  record: Pick<RequestRecord, "success" | "errorType" | "attempts">,
  t: TFunction,
): string | undefined {
  if (record.success || record.errorType !== "proxy") return undefined;
  const attempts = record.attempts ?? [];
  for (let index = attempts.length - 1; index >= 0; index--) {
    const proxy = attempts[index]?.proxy;
    if (proxy && !attempts[index]?.success) return attemptProxyText(proxy, t);
  }
  return undefined;
}
