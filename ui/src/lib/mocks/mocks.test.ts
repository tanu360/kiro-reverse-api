import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { createSession, getFirstRun } from "@/lib/api/session";
import { compareVersions, fetchRemoteVersion, getStatus, getVersion } from "@/lib/api/system";
import type { RequestErrorType, SessionCreateResponse } from "@/lib/api/types";
import { setSession } from "@/lib/auth/session";
import { mockDb, mockNowUnix, mockScenario, resetMockDb } from "./db";
import {
  buildHeatmap,
  buildModelMix,
  buildOverview,
  defaultModelMappings,
  makeAccount,
  makeObserveError,
  makeRequestRecord,
  mockClient,
  seedAccounts,
  seedRequests,
} from "./fixtures";
import { seedFullDataset } from "./fixtures-full";

const ERROR_TYPES: RequestErrorType[] = [
  "client_closed",
  "api_key_limit",
  "overage",
  "quota",
  "suspended",
  "profile",
  "auth",
  "stream",
  "no_accounts",
  "invalid_request",
  "rate_limit",
  "timeout",
  "upstream",
  "unknown",
];

describe("mock database", () => {
  it("re-seeds in place, keeping the object identity", () => {
    const ref = mockDb;
    const seededIds = mockDb.accounts.map((a) => a.id);
    mockDb.accounts.push(makeAccount());
    mockDb.firstRunPending = false;
    mockDb.failedLogins = 3;
    resetMockDb();
    expect(mockDb).toBe(ref);
    expect(mockDb.accounts.map((a) => a.id)).toEqual(seededIds);
    expect(mockDb.firstRunPending).toBe(true);
    expect(mockDb.failedLogins).toBe(0);
    expect(mockDb.adminPassword).toBe("12345678");
  });

  it("seeds the same data every time", () => {
    const now = mockNowUnix();
    expect(seedRequests(now, 320)).toEqual(seedRequests(now, 320));
    expect(mockClient("claude", 41)).toBe(mockClient("claude", 41));
    expect(seedAccounts().map((a) => a.id)).toEqual(seedAccounts().map((a) => a.id));
  });

  it("includes an account for every state the UI handles", () => {
    const now = mockNowUnix();
    const accounts = mockDb.accounts;
    expect(accounts).toHaveLength(8);
    const find = (predicate: (a: (typeof accounts)[number]) => boolean) =>
      expect(accounts.some(predicate)).toBe(true);
    find((a) => a.authMethod === "idc" && a.provider === "Enterprise" && a.usagePercent === 0.45);
    find(
      (a) =>
        a.provider === "BuilderId" &&
        a.usagePercent === 0.92 &&
        a.overageStatus === "ENABLED" &&
        a.weight === 3,
    );
    find((a) => a.authMethod === "social" && a.provider === "Google" && a.expiresAt < now);
    find((a) => a.banStatus === "BANNED" && !a.enabled);
    find(
      (a) =>
        a.banStatus === "BANNED" &&
        a.banReason === "AWS temporarily suspended - unusual user activity detected",
    );
    find(
      (a) =>
        a.authMethod === "api_key" &&
        a.expiresAt === 0 &&
        a.usageLimit === 0 &&
        a.region === "us-east-1",
    );
    find(
      (a) =>
        a.authMethod === "external_idp" &&
        a.profileArnPinned &&
        a.trialStatus === "ACTIVE" &&
        a.trialExpiresAt > now + 2 * 86_400 &&
        a.trialExpiresAt <= now + 3 * 86_400 &&
        a.overageCapability === "NOT_OVERAGE_CAPABLE",
    );
    find((a) => a.enabled && !a.hasToken && a.email === "");
    expect(accounts.filter((a) => a.nickname).length).toBe(2);
    expect(Object.keys(mockDb.secrets)).toHaveLength(8);
  });

  it("seeds 320 requests covering endpoints, models, failures and durations", () => {
    const requests = mockDb.requests;
    expect(requests).toHaveLength(320);
    for (let i = 1; i < requests.length; i++) {
      expect(requests[i].ts).toBeLessThanOrEqual(requests[i - 1].ts);
    }
    expect(requests.at(-1)?.ts).toBeGreaterThanOrEqual(mockNowUnix() - 86_400 - 60);
    expect(new Set(requests.map((r) => r.endpoint).filter(Boolean))).toEqual(
      new Set(["claude", "openai", "responses"]),
    );
    expect(new Set(requests.map((r) => r.model).filter(Boolean)).size).toBe(6);
    const failures = requests.filter((r) => !r.success);
    expect(failures.length / requests.length).toBeGreaterThan(0.06);
    expect(failures.length / requests.length).toBeLessThan(0.1);
    expect(new Set(failures.map((r) => r.errorType))).toEqual(new Set(ERROR_TYPES));
    const authRows = requests.filter(
      (r) =>
        !r.success && r.accountId === "" && r.model === "" && [401, 429].includes(r.status ?? 0),
    );
    expect(authRows).toHaveLength(3);
    expect(requests.slice(0, 25).some((r) => authRows.includes(r))).toBe(true);
    expect(requests.some((r) => r.durationMs === undefined)).toBe(true);
    expect(requests.some((r) => r.cacheReadTokens > 0)).toBe(true);
    expect(requests.some((r) => r.cacheWriteTokens > 0)).toBe(true);
  });

  it("seeds errors, API keys, backups and settings", () => {
    expect(mockDb.errors).toHaveLength(40);
    expect(mockDb.apiKeys).toHaveLength(4);
    expect(mockDb.apiKeys.some((k) => k.name === "team-a" && k.tokenLimit && k.creditLimit)).toBe(
      true,
    );
    expect(mockDb.apiKeys.some((k) => !k.name && !k.tokenLimit && !k.creditLimit)).toBe(true);
    expect(mockDb.apiKeys.some((k) => !k.enabled && (k.tokenLimit ?? 0) <= k.tokensUsed)).toBe(
      true,
    );
    expect(mockDb.apiKeys.some((k) => k.key.length <= 10 && k.keyMasked === k.key)).toBe(true);
    expect(mockDb.backups.map((b) => b.kind).sort()).toEqual(
      ["manual", "pre-restore", "pre-restore", "scheduled", "scheduled"].sort(),
    );
    expect(mockDb.backups.some((b) => b.note?.startsWith("auto before restore "))).toBe(true);
    expect(mockDb.backups.some((b) => b.note === "upload kiro-backup-x.json")).toBe(true);
    expect(mockDb.schedule).toMatchObject({ enabled: true, cadence: "daily", keep: 14 });
    expect(mockDb.modelMappings).toEqual(defaultModelMappings());
    expect(mockDb.proxy.proxyURL).toBe("socks5://user:p%40ss@127.0.0.1:1080");
    expect(mockDb.promptFilter.rules.map((r) => r.type)).toEqual(["regex", "lines-containing"]);
  });
});

describe("observe builders", () => {
  const now = 1_800_000_030; // 30 s into a minute
  const accountId = "acc-1";
  const requests = [
    makeRequestRecord({ ts: now, accountId, credits: 0.5 }),
    makeRequestRecord({
      ts: now - 3 * 60,
      accountId,
      success: false,
      credits: 0,
      inTokens: 0,
      outTokens: 0,
    }),
    makeRequestRecord({ ts: now - 2 * 3600, accountId }),
  ];
  // Two failed attempts before the failed request, one of them on another account.
  const errors = [
    makeObserveError({ ts: now - 3 * 60, accountId, model: "claude-sonnet-5" }),
    makeObserveError({ ts: now - 3 * 60, accountId: "acc-2", model: "claude-sonnet-5" }),
  ];
  const accounts = [
    makeAccount({ id: accountId, email: "a@b.io" }),
    makeAccount({ id: "acc-2", email: "b@b.io" }),
    makeAccount({ id: "idle", email: "idle@b.io" }),
  ];

  it("buildHeatmap returns windowMin cells with offset 0 = the current minute", () => {
    const heatmap = buildHeatmap(requests, accounts, 60, now, { errors });
    expect(heatmap.global.accountId).toBe("_global_");
    expect(heatmap.bucketMin).toBe(1);
    expect(heatmap.global.cells).toHaveLength(60);
    expect(heatmap.global.cells[0]).toEqual({ offset: 0, reqs: 1, failures: 0, credits: 0.5 });
    expect(heatmap.global.cells[3]).toEqual({ offset: 3, reqs: 1, failures: 1, retries: 2 });
    // Accounts with traffic in the last day, by id; the idle one has no ring.
    expect(heatmap.accounts.map((a) => a.accountId)).toEqual([accountId, "acc-2"]);
    expect(heatmap.accounts[0]).toEqual(expect.objectContaining({ accountId, email: "a@b.io" }));
    expect(heatmap.accounts[0].cells).toHaveLength(60);
    expect(heatmap.accounts[1].cells[3]).toEqual({ offset: 3, reqs: 0, failures: 0, retries: 1 });
    expect(heatmap.restCount).toBeUndefined();
    expect(buildHeatmap([], [], 120, now).accounts).toEqual([]);
  });

  it("buildHeatmap honours scope, top, sparse and bucketMin like Go", () => {
    expect(buildHeatmap(requests, accounts, 60, now, { errors, scope: "global" }).accounts).toEqual(
      [],
    );
    const top = buildHeatmap(requests, accounts, 60, now, { errors, top: 1 });
    expect(top.accounts.map((a) => a.accountId)).toEqual([accountId]);
    expect(top.restCount).toBe(1);
    const sparse = buildHeatmap(requests, accounts, 60, now, { errors, sparse: true });
    expect(sparse.global.cells.map((c) => c.offset)).toEqual([0, 3]);
    const buckets = buildHeatmap(requests, accounts, 60, now, { errors, bucketMin: 5 });
    expect(buckets.bucketMin).toBe(5);
    expect(buckets.global.cells).toHaveLength(12);
    expect(buckets.global.cells[0]).toEqual({
      offset: 0,
      reqs: 2,
      failures: 1,
      retries: 2,
      credits: 0.5,
    });
  });

  it("buildOverview counts final requests in the 1, 5 and 60 minute windows", () => {
    const overview = buildOverview(requests, now, now - 60, { errors, accounts });
    expect(overview.rpm1).toBe(1);
    expect(overview.rpm5Avg).toBe(2 / 5);
    expect(overview.errRate5).toBe(0.5);
    expect(overview.errors60).toBe(1);
    expect(overview.successes60).toBe(1);
    expect(overview.retries60).toBe(2);
    expect(overview.activeAccts).toBe(1);
    // Rings come from the last day whatever the start time; acc-2 has a retry-only ring.
    expect(overview.totalAccts).toBe(2);
    expect(overview.enabledAccts).toBe(3);
    expect(overview.availableAccts).toBe(3);
    expect(overview.series.rpm).toHaveLength(30);
    expect(overview.series.rpm.slice(-4)).toEqual([1, 0, 0, 1]);
    expect(overview.series.errRate.slice(-4)).toEqual([1, 0, 0, 0]);
    expect(overview.series.credits.at(-1)).toBe(0.5);
  });

  it("buildOverview counts enabled and available accounts like Go", () => {
    const { enabledAccts, availableAccts } = buildOverview([], now, now, {
      accounts: [
        makeAccount({ id: "ok" }),
        makeAccount({ id: "off", enabled: false }),
        makeAccount({ id: "banned", banStatus: "DISABLED" }),
        makeAccount({ id: "silent", silent: true }),
        makeAccount({ id: "over", usageCurrent: 50, usageLimit: 50 }),
      ],
    });
    expect({ enabledAccts, availableAccts }).toEqual({ enabledAccts: 4, availableAccts: 1 });
  });

  it("buildModelMix counts every final request once and failed attempts as retries", () => {
    const [entry] = buildModelMix(requests, errors);
    expect(entry.reqs).toBe(3);
    expect(entry.retries).toBe(2);
    expect(entry.inTokens).toBe(2400);
  });
});

describe("core handlers", () => {
  it("signs in with the first-run password, then hides it", async () => {
    await expect(getFirstRun()).resolves.toEqual({ password: "12345678" });
    const session = (await createSession("12345678")) as SessionCreateResponse;
    expect(session.token).toMatch(/^mock-/);
    expect(session.expiresAt).toBeGreaterThan(Date.now() + 11 * 3600 * 1000);
    await expect(getFirstRun()).resolves.toEqual({ password: "" });
  });

  it("answers the 6th wrong password with 429 and Retry-After", async () => {
    for (let i = 0; i < 5; i++) {
      const error = await createSession("wrong").catch((e: unknown) => e);
      expect((error as ApiError).status).toBe(401);
    }
    const error = await createSession("wrong").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(429);
    expect((error as ApiError).retryAfter).toBe(60);
  });

  it("requires a mock token for /status", async () => {
    await expect(getStatus()).rejects.toMatchObject({ status: 401 });
    setSession({ token: "mock-reload", expiresAt: Date.now() + 3_600_000, remember: false });
    const status = await getStatus();
    expect(status.accounts).toBe(8);
    expect(status.totalRequests).toBe(320);
    expect(status.totalBanned).toBe(2);
  });

  it("serves a remote version equal to the running one", async () => {
    setSession({ token: "mock-reload", expiresAt: Date.now() + 3_600_000, remember: false });
    const local = await getVersion();
    const remote = await fetchRemoteVersion();
    expect(local.version).toBe("v2.1.0");
    expect(compareVersions(local.version, remote.version)).toBe(0);
  });
});

/** proxy/request_trace.go classifyRequestError, to check that seeded messages match their type. */
function classify(status: number, message: string): RequestErrorType {
  const lower = message.toLowerCase();
  const has = (...markers: string[]) => markers.some((m) => lower.includes(m));
  if (status === 499) return "client_closed";
  if (status === 429 && has("limit exceeded", "api key call limit")) return "api_key_limit";
  if (has("402") && has("overage")) return "overage";
  if (
    /(^|[^A-Za-z0-9])429([^A-Za-z0-9]|$)/.test(message) ||
    has("quota", "monthly", "usage limit")
  ) {
    return "quota";
  }
  if (has("temporarily_suspended", "temporarily is suspended", "account suspended")) {
    return "suspended";
  }
  if (has("no available kiro profile")) return "profile";
  // Before auth: a proxy's own "authentication failed" or "Forbidden" says nothing about the token.
  if (isProxyFailure(message)) return "proxy";
  if (
    has("http 401", "http 403", "unauthorized", "forbidden", "authentication failed") ||
    has("token invalid", "token expired", "invalid_grant") ||
    status === 401
  ) {
    return "auth";
  }
  if (has("upstream stream ended", "upstream truncated response", "upstream event stream")) {
    return "stream";
  }
  if (has("no available accounts")) return "no_accounts";
  if (status === 400 || status === 404 || status === 405) return "invalid_request";
  if (status === 429) return "rate_limit";
  if (has("timeout", "deadline exceeded")) return "timeout";
  if (status >= 500 || status === 0) return "upstream";
  return "unknown";
}

/** proxy/proxy_failure.go isProxyFailureMessage: the fixed wording, or Go's raw proxy text. */
function isProxyFailure(message: string): boolean {
  const lower = message.toLowerCase();
  const markers = [
    "no healthy outbound proxy",
    "outbound pool proxy failed: ",
    "outbound proxy failed: ",
    "no connection through the proxy within",
    "proxy connect timeout",
    "socks connect ",
    "proxyconnect ",
  ];
  if (markers.some((m) => lower.includes(m))) return true;
  // A CONNECT the proxy refused leaves Go's bare reason phrase after the URL.
  const cause = /^[A-Z][A-Za-z]* "[^"]*": (.+)$/.exec(message)?.[1]?.trim();
  if (!cause) return false;
  return (
    /^[1-5]\d\d \S/.test(cause) ||
    [
      "bad request",
      "unauthorized",
      "forbidden",
      "not found",
      "method not allowed",
      "proxy authentication required",
      "too many requests",
      "internal server error",
      "bad gateway",
      "service unavailable",
      "gateway timeout",
    ].includes(cause.toLowerCase())
  );
}

describe("request error classifier", () => {
  it("files a call limit as an API key limit and an unknown model as an invalid request", () => {
    expect(classify(429, "API key call limit reached: 2 of 2 successful calls used")).toBe(
      "api_key_limit",
    );
    expect(classify(404, 'model "gpt-6.1-sol" is not available on any account')).toBe(
      "invalid_request",
    );
  });

  it("files proxy failures as proxy errors, before auth", () => {
    expect(classify(503, "outbound proxy failed: connection refused or reset")).toBe("proxy");
    expect(classify(503, "no healthy outbound proxy in the pool")).toBe("proxy");
    expect(classify(503, "outbound pool proxy failed: proxy rejected the sign-in")).toBe("proxy");
    expect(
      classify(
        500,
        'Post "https://q.us-east-1.amazonaws.com/generateAssistantResponse": Forbidden',
      ),
    ).toBe("proxy");
    expect(
      classify(
        503,
        'Post "https://q.us-east-1.amazonaws.com/generateAssistantResponse": socks connect tcp 127.0.0.1:1080->q.us-east-1.amazonaws.com:443: username/password authentication failed',
      ),
    ).toBe("proxy");
    expect(classify(500, 'Post "https://kiro.invalid": EOF')).toBe("upstream");
    expect(classify(500, "HTTP 403: forbidden")).toBe("auth");
  });
});

describe("mock clients", () => {
  it("puts Claude Code and Codex on their own APIs, and no tool on a row without an endpoint", () => {
    const seeded = seedRequests(mockNowUnix(), 320);
    const clients = new Set(seeded.map((r) => r.client));
    expect(clients).toEqual(
      new Set(["claude-code", "codex", "opencode", "cline", "roo-code", "kilo-code", undefined]),
    );
    for (const row of seeded) {
      if (row.client === "claude-code") expect(row.endpoint).toBe("claude");
      if (row.client === "codex") expect(row.endpoint).toBe("responses");
      if (!row.endpoint) expect(row.client).toBeUndefined();
    }
    expect(mockClient(undefined, 7)).toBeUndefined();
  });
});

describe("full dataset (the browser default, polished for screenshots)", () => {
  const now = mockNowUnix();
  const started = performance.now();
  const full = seedFullDataset(now);
  const elapsed = performance.now() - started;
  const values = <T>(rows: T[], pick: (row: T) => unknown) => new Set(rows.map(pick));

  it("is large, quick and the same on every load", () => {
    expect(full.accounts.length).toBeGreaterThanOrEqual(80);
    expect(full.accounts.length).toBeLessThanOrEqual(150);
    expect(full.requests.length).toBeGreaterThanOrEqual(8_000);
    expect(full.requests.length).toBeLessThanOrEqual(15_000);
    expect(full.apiKeys.length).toBeGreaterThanOrEqual(25);
    expect(full.backups.length).toBeGreaterThanOrEqual(40);
    expect(full.errors).toHaveLength(100);
    expect(elapsed).toBeLessThan(600);
    const again = seedFullDataset(now);
    expect(again.accounts.map((a) => a.id)).toEqual(full.accounts.map((a) => a.id));
    expect(again.requests.slice(0, 50)).toEqual(full.requests.slice(0, 50));
    expect(new Set(full.accounts.map((a) => a.id)).size).toBe(full.accounts.length);
  });

  it("names a realistic mix of coding tools, each on the API it calls", () => {
    const clients = values(full.requests, (r) => r.client);
    for (const client of ["claude-code", "codex", "opencode", "cline", "roo-code", "kilo-code"]) {
      expect(clients).toContain(client);
    }
    // Some calls come from no tool the server knows (an SDK script).
    expect(clients).toContain(undefined);
    const of = (client: string) =>
      values(
        full.requests.filter((r) => r.client === client),
        (r) => r.endpoint,
      );
    expect(of("claude-code")).toEqual(new Set(["claude"]));
    expect(of("codex")).toEqual(new Set(["responses"]));
    const claude = full.requests.filter((r) => r.endpoint === "claude");
    const share = claude.filter((r) => r.client === "claude-code").length / claude.length;
    expect(share).toBeGreaterThan(0.45);
    expect(share).toBeLessThan(0.75);
  });

  it("covers every account state", () => {
    const accounts = full.accounts;
    const authMethods = values(accounts, (a) => a.authMethod);
    for (const method of [
      "idc",
      "social",
      "builderid",
      "external_idp",
      "api_key",
      "apikey",
      "github",
      "google",
      "",
      "saml",
    ]) {
      expect(authMethods).toContain(method);
    }
    for (const provider of [
      "Enterprise",
      "BuilderId",
      "Google",
      "Github",
      "APIKey",
      "AzureAD",
      "",
    ]) {
      expect(values(accounts, (a) => a.provider)).toContain(provider);
    }
    for (const ban of ["", "ACTIVE", "BANNED", "DISABLED"]) {
      expect(values(accounts, (a) => a.banStatus)).toContain(ban);
    }
    for (const overage of ["", "ENABLED", "DISABLED", "enabled"]) {
      expect(values(accounts, (a) => a.overageStatus)).toContain(overage);
    }
    for (const capability of ["", "OVERAGE_CAPABLE", "NOT_OVERAGE_CAPABLE"]) {
      expect(values(accounts, (a) => a.overageCapability)).toContain(capability);
    }
    const plans = values(accounts, (a) => a.subscriptionType);
    for (const plan of ["", "FREE", "PRO", "PRO_PLUS", "POWER", "Q_DEVELOPER_ENTERPRISE_CUSTOM"]) {
      expect(plans).toContain(plan);
    }
    for (const tier of ["FREE", "PRO", "PRO_PLUS", "POWER"]) {
      expect(plans).toContain(`Q_DEVELOPER_STANDALONE_${tier}`);
    }
    for (const trial of ["", "ACTIVE", "EXPIRED"]) {
      expect(values(accounts, (a) => a.trialStatus)).toContain(trial);
    }
    for (const region of [
      "us-east-1",
      "eu-central-1",
      "us-west-2",
      "ap-southeast-2",
      "eu-west-1",
    ]) {
      expect(values(accounts, (a) => a.region)).toContain(region);
    }
    const some = (predicate: (a: (typeof accounts)[number]) => boolean) =>
      expect(accounts.some(predicate)).toBe(true);
    some((a) => !a.enabled && a.banStatus === "");
    some((a) => a.silent && a.silentReason.length > 100);
    some((a) => !a.hasToken);
    some((a) => a.expiresAt === 0);
    some((a) => a.expiresAt > now && a.expiresAt < now + 60);
    some((a) => a.expiresAt > now + 30 * 86_400);
    some((a) => a.expiresAt > 0 && a.expiresAt < now - 365 * 86_400);
    some((a) => a.usageLimit > 0 && a.usagePercent === 0);
    some((a) => a.usagePercent === 1);
    some((a) => a.usagePercent > 1);
    some((a) => a.currentOverages > a.overageCap && a.overageCap > 0);
    some((a) => a.requestCount === 0 && a.lastUsed === 0);
    some((a) => a.totalTokens > 1_000_000_000);
    some((a) => a.totalCredits > 0 && a.totalCredits < 0.001);
    some((a) => a.profileArnPinned);
    some((a) => a.proxyURL !== "");
    some((a) => a.weight >= 100);
    some((a) => a.trialExpiresAt > now && a.trialExpiresAt < now + 86_400);
  });

  it("covers every request shape, with types the server would classify the same way", () => {
    const requests = full.requests;
    for (let i = 1; i < requests.length; i++) {
      expect(requests[i].ts).toBeLessThanOrEqual(requests[i - 1].ts);
      expect(requests[i].id).toBe((requests[i - 1].id ?? 0) - 1);
    }
    expect(requests.at(-1)?.ts).toBeLessThan(now - 29 * 86_400);
    expect(requests.filter((r) => r.ts > now - 3600).length).toBeGreaterThan(500);
    expect(values(requests, (r) => r.endpoint)).toEqual(
      new Set(["claude", "openai", "responses", undefined]),
    );
    expect(values(requests, (r) => r.model).size).toBeGreaterThanOrEqual(12);
    const failures = requests.filter((r) => !r.success);
    expect(values(failures, (r) => r.errorType)).toEqual(new Set(ERROR_TYPES));
    for (const r of failures) {
      expect(classify(r.status ?? 0, r.message ?? "")).toBe(r.errorType);
    }
    expect(requests.some((r) => r.status === undefined && !r.success)).toBe(true);
    expect(requests.some((r) => r.durationMs === undefined)).toBe(true);
    expect(requests.some((r) => (r.message?.length ?? 0) === 500)).toBe(true);
    expect(requests.some((r) => r.accountId === "" && r.model === "")).toBe(true);
    expect(requests.some((r) => r.inTokens >= 990_000)).toBe(true);
    expect(requests.some((r) => r.cacheReadTokens > 0 && r.cacheWriteTokens > 0)).toBe(true);
    expect(requests.some((r) => r.model.endsWith("-thinking"))).toBe(true);
    expect(requests.some((r) => !r.success && r.credits > 0)).toBe(true);
    const keyIds = new Set(full.apiKeys.map((k) => k.id));
    expect(requests.some((r) => r.apiKeyId && !keyIds.has(r.apiKeyId))).toBe(true);
    const accountIds = new Set(full.accounts.map((a) => a.id));
    expect(requests.some((r) => r.accountId && !accountIds.has(r.accountId))).toBe(true);
    expect(full.errors.every((e) => (e.message?.length ?? 0) <= 240)).toBe(true);
  });

  it("seeds valid model mappings and every settings variant", () => {
    const keys = full.modelMappings.map((m) => m.key);
    expect(keys.length).toBeGreaterThanOrEqual(12);
    expect(new Set(keys).size).toBe(keys.length);
    for (const { key, value } of full.modelMappings) {
      expect(key).toBe(key.toLowerCase());
      expect(new TextEncoder().encode(key).length).toBeLessThanOrEqual(256);
      expect(keys).not.toContain(value.toLowerCase());
    }
    expect(values(full.promptFilter.rules, (r) => r.type)).toEqual(
      new Set(["regex", "lines-containing", "contains"]),
    );
    expect(values(full.promptFilter.rules, (r) => r.enabled)).toEqual(new Set([true, false]));
    expect(values(full.backups, (b) => b.kind)).toEqual(
      new Set(["manual", "scheduled", "pre-restore", "legacy-import"]),
    );
    expect(full.backups.some((b) => b.accountCnt === undefined)).toBe(true);
    expect(full.backups.some((b) => b.includesCredentials === false)).toBe(true);
    expect(full.apiKeys.some((k) => !k.enabled)).toBe(true);
    expect(full.apiKeys.some((k) => !k.lastUsedAt)).toBe(true);
    expect(full.apiKeys.some((k) => k.key.length <= 10)).toBe(true);
  });

  it("switches the served dataset and keeps the small seed for tests", () => {
    try {
      resetMockDb("empty");
      expect(mockScenario()).toBe("empty");
      expect(mockDb.accounts).toEqual([]);
      resetMockDb();
      expect(mockScenario()).toBe("empty");
      resetMockDb("full");
      expect(mockDb.accounts.length).toBe(full.accounts.length);
      expect(mockDb.remoteVersion.version).not.toBe(mockDb.version);
    } finally {
      resetMockDb("small");
    }
    expect(mockDb.accounts).toHaveLength(8);
  });
});
