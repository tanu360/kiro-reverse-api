import type { AccountListParams, AccountsPageParams, RecentRequestsParams } from "./types";

export const queryKeys = {
  status: ["status"] as const,
  version: ["version"] as const,
  remoteVersion: ["remote-version"] as const,
  /** GET /update: the self-update (proxy/update_api.go). */
  update: ["update"] as const,
  firstRun: ["first-run"] as const,
  accounts: {
    all: ["accounts"] as const,
    /** Every account; also the prefix of the three below, so a change refetches them all. */
    list: () => ["accounts", "list"] as const,
    pages: () => ["accounts", "list", "page"] as const,
    page: (p: AccountsPageParams) => ["accounts", "list", "page", p] as const,
    refs: (p: AccountListParams) => ["accounts", "list", "refs", p] as const,
    one: (id: string) => ["accounts", "list", "one", id] as const,
    duplicates: () => ["accounts", "duplicates"] as const,
    forecast: () => ["accounts", "forecast"] as const,
    cacheUsage: () => ["accounts", "cache-usage"] as const,
    profiles: (id: string) => ["accounts", "detail", id, "profiles"] as const,
    models: (id: string) => ["accounts", "detail", id, "models"] as const,
    modelsCached: (id: string) => ["accounts", "detail", id, "models-cached"] as const,
  },
  observe: {
    all: ["observe"] as const,
    overview: () => ["observe", "overview"] as const,
    /** The default shape keeps the original 3-part key; shaped requests add their params. */
    heatmap: (
      windowMin: number,
      params?: { scope?: "global" | "all"; top?: number; bucketMin?: number },
    ) => {
      const shape = {
        ...(params?.scope === "global" ? { scope: "global" as const } : {}),
        ...(params?.top && params.top > 0 ? { top: params.top } : {}),
        ...(params?.bucketMin && params.bucketMin > 1 ? { bucketMin: params.bucketMin } : {}),
      };
      return Object.keys(shape).length > 0
        ? (["observe", "heatmap", windowMin, shape] as const)
        : (["observe", "heatmap", windowMin] as const);
    },
    modelMix: () => ["observe", "model-mix"] as const,
    trafficHistory: (tzOffset: number) => ["observe", "traffic-history", tzOffset] as const,
    accountActivity: () => ["observe", "account-activity"] as const,
  },
  requests: {
    all: ["requests"] as const,
    list: (p: RecentRequestsParams) => ["requests", "list", p] as const,
    counts: () => ["requests", "counts"] as const,
    conversation: (id: string) => ["requests", "conversation", id] as const,
    body: (id: number) => ["requests", "body", id] as const,
  },
  apiKeys: {
    all: ["api-keys"] as const,
    list: () => ["api-keys", "list"] as const,
    /** GET /models: the names a key's model list can hold (proxy/handler.go apiListModels). */
    models: () => ["api-keys", "models"] as const,
  },
  settings: {
    all: ["settings"] as const,
    general: () => ["settings", "general"] as const,
    thinking: () => ["settings", "thinking"] as const,
    modelMappings: () => ["settings", "model-mappings"] as const,
    endpoint: () => ["settings", "endpoint"] as const,
    upstream: () => ["settings", "upstream"] as const,
    proxy: () => ["settings", "proxy"] as const,
    logRetention: () => ["settings", "log-retention"] as const,
    proxyPool: () => ["settings", "proxy-pool"] as const,
    promptFilter: () => ["settings", "prompt-filter"] as const,
    responseHeaders: () => ["settings", "response-headers"] as const,
    twoFactor: () => ["settings", "two-factor"] as const,
    metrics: () => ["settings", "metrics"] as const,
    tunnel: () => ["settings", "tunnel"] as const,
  },
  /** The API key holder's panel (/user/api); never mixed with the admin keys above. */
  userPanel: {
    all: ["user-panel"] as const,
    key: () => ["user-panel", "key"] as const,
    usage: (range: string, tzOffset: number) => ["user-panel", "usage", range, tzOffset] as const,
    breakdown: (range: string, tzOffset: number) =>
      ["user-panel", "usage", "breakdown", range, tzOffset] as const,
    requests: (params: { page: number; pageSize: number; status: string }) =>
      ["user-panel", "requests", params] as const,
  },
  backups: {
    all: ["backups"] as const,
    list: () => ["backups", "list"] as const,
    schedule: () => ["backups", "schedule"] as const,
  },
};
