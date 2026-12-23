import { describe, expect, it } from "vitest";
import { mapCredential } from "@/features/add-account/lib/credentials-mapping";
import type { AccountFull, ExportData, ModelInfo } from "@/lib/api/types";
import { type TParams, translate } from "@/lib/i18n";
import { makeAccount, makeAccountFull, makeModelInfo } from "@/lib/mocks/fixtures";
import {
  accountStatus,
  authKey,
  buildCopyJson,
  buildExportCopy,
  creditTone,
  describeFailures,
  filterAccounts,
  filterOptions,
  formatAuthMethod,
  formatCreditAmount,
  formatResetDate,
  formatTokenExpiry,
  hasMaskedProxyPassword,
  isBanned,
  isHeld,
  isValidMachineId,
  isValidProxyUrl,
  planLabel,
  proxyDisplayUrl,
  sortAccounts,
  sortModels,
  statusFilterGroup,
  statusGroup,
  subscriptionLabel,
  subscriptionTier,
  supportsKiroProfiles,
  tokenExpiry,
  trialExpiry,
  usagePercent,
} from "./account-model";

// Returns the key, so tests check which message is chosen and not its wording.
const t = (key: string) => key;

const NOW_SEC = 1_800_000_000;
const DAY = 86_400;

describe("subscriptionTier / subscriptionLabel", () => {
  it("checks POWER before PRO_PLUS before PRO_MAX before PRO", () => {
    expect(subscriptionTier("Q_DEVELOPER_STANDALONE_POWER")).toBe("power");
    // A type naming both POWER and PRO is Power: POWER is checked first.
    expect(subscriptionTier("PRO_POWER")).toBe("power");
    expect(subscriptionTier("q_developer_standalone_pro_plus")).toBe("proPlus");
    expect(subscriptionTier("KIRO_PROPLUS")).toBe("proPlus");
    expect(subscriptionTier("Q_DEVELOPER_STANDALONE_PRO_MAX")).toBe("proMax");
    expect(subscriptionTier("PRO_MAX")).toBe("proMax");
    expect(subscriptionTier("Q_DEVELOPER_STANDALONE_PRO")).toBe("pro");
    expect(subscriptionTier("Q_DEVELOPER_STANDALONE_FREE")).toBe("free");
  });

  it("treats an empty type as Free and shows an unknown type as-is", () => {
    expect(subscriptionTier("")).toBe("free");
    expect(subscriptionLabel("", t)).toBe("subscription.free");
    expect(subscriptionTier("ENTERPRISE_SEAT")).toBeNull();
    expect(subscriptionLabel("ENTERPRISE_SEAT", t)).toBe("ENTERPRISE_SEAT");
    expect(subscriptionLabel("Q_DEVELOPER_STANDALONE_PRO_PLUS", t)).toBe("subscription.proPlus");
    expect(subscriptionLabel("PRO_MAX", t)).toBe("subscription.proMax");
  });
});

describe("formatAuthMethod", () => {
  it("maps every known method, case-insensitively", () => {
    expect(formatAuthMethod("idc", t)).toBe("auth.enterprise");
    expect(formatAuthMethod("external_idp", t)).toBe("auth.microsoft");
    expect(formatAuthMethod("AzureAD", t)).toBe("auth.microsoft");
    expect(formatAuthMethod("apikey", t)).toBe("auth.apiKey");
    expect(formatAuthMethod("api_key", t)).toBe("auth.apiKey");
    expect(formatAuthMethod("social", t)).toBe("auth.social");
    expect(formatAuthMethod("BuilderID", t)).toBe("auth.builderId");
    expect(formatAuthMethod("Github", t)).toBe("auth.github");
    expect(formatAuthMethod("google", t)).toBe("auth.google");
  });

  it("returns an unknown method raw and an empty one as a dash", () => {
    expect(formatAuthMethod("SomethingNew", t)).toBe("SomethingNew");
    // The server's provider name for IAM Identity Center accounts is translated.
    expect(formatAuthMethod("Enterprise", t)).toBe("auth.enterprise");
    expect(formatAuthMethod("", t)).toBe("—");
  });
});

describe("accountStatus", () => {
  const status = (overrides: Parameters<typeof makeAccount>[0]) =>
    accountStatus(makeAccount({ expiresAt: 0, ...overrides }), NOW_SEC);

  it("keeps an account past its plan credits active while overage lets it serve (pool/account.go)", () => {
    const spent = { usageLimit: 50, usageCurrent: 60 };
    expect(status(spent)).toBe("outOfCredits");
    expect(status({ ...spent, overageStatus: "ENABLED" })).toBe("active");
    expect(accountStatus(makeAccount({ expiresAt: 0, ...spent }), NOW_SEC, true)).toBe("active");
  });

  it("shows an account at its admin-set credit limit, whatever its overage", () => {
    const capped = { creditLimit: 40, creditLimitHit: true, usageLimit: 50, usageCurrent: 40 };
    expect(status(capped)).toBe("creditLimit");
    expect(status({ ...capped, overageStatus: "ENABLED" })).toBe("creditLimit");
    expect(status({ ...capped, usageCurrent: 50 })).toBe("outOfCredits");
    expect(status({ ...capped, banStatus: "BANNED" })).toBe("banned");
    expect(status({ creditLimit: 40, usageCurrent: 10 })).toBe("active");
  });

  it("counts a silenced account as disabled: the pool leaves it out", () => {
    expect(status({ enabled: true, silent: true })).toBe("disabled");
  });

  it("shows Banned or Suspended first, and counts an unknown ban value as banned", () => {
    expect(status({ banStatus: "BANNED", enabled: false })).toBe("banned");
    expect(
      status({
        banStatus: "BANNED",
        banReason: "AWS temporarily suspended - unusual user activity detected",
        enabled: false,
      }),
    ).toBe("suspended");
    expect(status({ banStatus: "LOCKED" })).toBe("banned");
    expect(status({ banStatus: "BANNED", usageLimit: 50, usageCurrent: 60 })).toBe("banned");
  });

  it("then No token, Out of credits (the server's rule) and an expired token", () => {
    expect(status({ hasToken: false, usageLimit: 50, usageCurrent: 60 })).toBe("noToken");
    expect(status({ usageLimit: 50, usageCurrent: 50, expiresAt: NOW_SEC - 1 })).toBe(
      "outOfCredits",
    );
    expect(status({ usageLimit: 50, usageCurrent: 49.9 })).toBe("active");
    expect(status({ usageLimit: 0, usageCurrent: 10 })).toBe("active");
    expect(status({ expiresAt: NOW_SEC - 1, enabled: false })).toBe("expired");
  });

  it("shows Disabled only for an otherwise healthy account, else Active", () => {
    expect(status({ enabled: false })).toBe("disabled");
    expect(status({ expiresAt: NOW_SEC + 60, banStatus: "ACTIVE" })).toBe("active");
  });

  it("reads the server's DISABLED ban status as Disabled, not as a ban", () => {
    // config.SetAccountEnabled writes it when an account is switched off.
    expect(status({ banStatus: "DISABLED", enabled: false })).toBe("disabled");
    expect(status({ banStatus: "DISABLED", enabled: true })).toBe("disabled");
    // It keeps its place in the order: a missing token still wins.
    expect(status({ banStatus: "DISABLED", enabled: false, hasToken: false })).toBe("noToken");
  });
});

describe("filterAccounts / filterOptions", () => {
  const accounts = [
    makeAccount({
      id: "a",
      email: "Dana@Example.com",
      nickname: "Primary",
      enabled: true,
      expiresAt: 0,
      subscriptionType: "Q_DEVELOPER_STANDALONE_PRO",
      authMethod: "idc",
      provider: "",
      region: "eu-west-1",
    }),
    makeAccount({
      id: "b",
      email: "bob@example.com",
      nickname: "",
      enabled: false,
      expiresAt: 0,
      subscriptionType: "FREE",
      authMethod: "social",
      provider: "Enterprise",
      region: "",
    }),
    makeAccount({ id: "c", email: "carol@example.com", enabled: false, banStatus: "BANNED" }),
    makeAccount({
      id: "d",
      email: "dave@example.com",
      enabled: false,
      banStatus: "BANNED",
      banReason: "AWS temporarily suspended - unusual user activity detected",
    }),
    makeAccount({
      id: "e",
      email: "erin@example.com",
      enabled: false,
      expiresAt: 0,
      banStatus: "DISABLED",
    }),
  ];
  const ids = (list: { id: string }[]) => list.map((a) => a.id);

  it("matches every set filter against the value the row shows", () => {
    expect(ids(filterAccounts(accounts, {}, NOW_SEC))).toEqual(["a", "b", "c", "d", "e"]);
    expect(ids(filterAccounts(accounts, { enabled: "on" }, NOW_SEC))).toEqual(["a"]);
    expect(ids(filterAccounts(accounts, { status: "disabled" }, NOW_SEC))).toEqual(["b", "e"]);
    expect(ids(filterAccounts(accounts, { status: "banned" }, NOW_SEC))).toEqual(["c"]);
    // Needs attention takes every problem status: banned and suspended here.
    expect(ids(filterAccounts(accounts, { status: "attention" }, NOW_SEC))).toEqual(["c", "d"]);
    expect(ids(filterAccounts(accounts, { plan: "pro" }, NOW_SEC))).toEqual(["a"]);
    // The provider wins over the auth method, and both names of a method share one id.
    expect(ids(filterAccounts(accounts, { auth: "enterprise" }, NOW_SEC))).toEqual(["a", "b"]);
    expect(ids(filterAccounts(accounts, { region: "us-east-1", enabled: "off" }, NOW_SEC))).toEqual(
      ["b", "c", "d", "e"],
    );
  });

  it("searches email or nickname, case-insensitively", () => {
    expect(ids(filterAccounts(accounts, { q: "dana@" }, NOW_SEC))).toEqual(["a"]);
    expect(ids(filterAccounts(accounts, { q: "PRIM" }, NOW_SEC))).toEqual(["a"]);
    expect(ids(filterAccounts(accounts, { q: "  bob  " }, NOW_SEC))).toEqual(["b"]);
    expect(ids(filterAccounts(accounts, { q: "bob", enabled: "on" }, NOW_SEC))).toEqual([]);
  });

  it("lists each value once with its count, statuses worst first", () => {
    expect(filterOptions(accounts, "status", t, NOW_SEC)).toEqual([
      { value: "banned", label: "health.banned", count: 1 },
      { value: "suspended", label: "health.suspended", count: 1 },
      { value: "disabled", label: "health.disabled", count: 2 },
      { value: "active", label: "health.active", count: 1 },
    ]);
    expect(filterOptions(accounts, "enabled", t, NOW_SEC).map((o) => [o.value, o.count])).toEqual([
      ["on", 1],
      ["off", 4],
    ]);
  });

  it("gives every name of an auth method one id", () => {
    expect(authKey({ provider: "", authMethod: "idc" })).toBe("enterprise");
    expect(authKey({ provider: "BuilderId", authMethod: "social" })).toBe("builderId");
    expect(authKey({ provider: "Okta", authMethod: "external_idp" })).toBe("okta");
  });

  it("offers Kiro profiles only where Kiro lists them", () => {
    expect(supportsKiroProfiles({ provider: "", authMethod: "idc" })).toBe(true);
    expect(supportsKiroProfiles({ provider: "", authMethod: "external_idp" })).toBe(true);
    expect(supportsKiroProfiles({ provider: "Okta", authMethod: "external_idp" })).toBe(true);
    expect(supportsKiroProfiles({ provider: "BuilderId", authMethod: "idc" })).toBe(false);
    expect(supportsKiroProfiles({ provider: "Google", authMethod: "social" })).toBe(false);
    expect(supportsKiroProfiles({ provider: "Github", authMethod: "social" })).toBe(false);
    expect(supportsKiroProfiles({ provider: "", authMethod: "api_key" })).toBe(false);
  });

  it("searches notes and tags too", () => {
    const tagged = [
      makeAccount({ id: "n", email: "n@example.com", notes: "Owner: Ops\nrotate in May" }),
      makeAccount({ id: "t", email: "t@example.com", tags: ["Team-A", "backup"] }),
      makeAccount({ id: "x", email: "x@example.com" }),
    ];
    expect(ids(filterAccounts(tagged, { q: "ROTATE" }, NOW_SEC))).toEqual(["n"]);
    expect(ids(filterAccounts(tagged, { q: "team-a" }, NOW_SEC))).toEqual(["t"]);
    expect(ids(filterAccounts(tagged, { q: "back" }, NOW_SEC))).toEqual(["t"]);
  });

  it("filters by tag ignoring case and counts each tag once per account", () => {
    const tagged = [
      makeAccount({ id: "p", tags: ["Team-A", "backup"] }),
      makeAccount({ id: "q", tags: ["team-a"] }),
      makeAccount({ id: "r", tags: [] }),
    ];
    expect(ids(filterAccounts(tagged, { tag: "TEAM-A" }, NOW_SEC))).toEqual(["p", "q"]);
    expect(ids(filterAccounts(tagged, { tag: "backup", q: "nobody" }, NOW_SEC))).toEqual([]);
    expect(filterOptions(tagged, "tag", t, NOW_SEC)).toEqual([
      { value: "backup", label: "backup", count: 1 },
      { value: "team-a", label: "Team-A", count: 2 },
    ]);
    expect(filterOptions([makeAccount({ id: "s" })], "tag", t, NOW_SEC)).toEqual([]);
  });

  it("knows which accounts are banned, and that DISABLED is not a ban", () => {
    expect(isBanned(accounts[2])).toBe(true);
    expect(isBanned(accounts[3])).toBe(true);
    expect(isBanned(accounts[0])).toBe(false);
    expect(isBanned(accounts[4])).toBe(false);
    expect(isHeld(accounts[4])).toBe(true);
  });
});

describe("sortAccounts", () => {
  const accounts = [
    makeAccount({ id: "a", email: "b@x.com", requestCount: 5, lastUsed: 0, expiresAt: 0 }),
    makeAccount({ id: "b", email: "a@x.com", requestCount: 9, lastUsed: 100, usageLimit: 0 }),
    makeAccount({ id: "c", email: "c@x.com", requestCount: 5, lastUsed: 300, banStatus: "BANNED" }),
  ];
  const ids = (list: { id: string }[]) => list.map((a) => a.id);

  it("keeps the server order without a sort", () => {
    expect(sortAccounts(accounts, undefined, false, NOW_SEC)).toBe(accounts);
  });

  it("sorts both ways and keeps ties in server order", () => {
    expect(ids(sortAccounts(accounts, "account", false, NOW_SEC))).toEqual(["b", "a", "c"]);
    expect(ids(sortAccounts(accounts, "requests", true, NOW_SEC))).toEqual(["b", "a", "c"]);
    expect(ids(sortAccounts(accounts, "requests", false, NOW_SEC))).toEqual(["a", "c", "b"]);
    expect(ids(sortAccounts(accounts, "status", false, NOW_SEC))[0]).toBe("c");
  });

  it("keeps missing values last in both directions", () => {
    expect(ids(sortAccounts(accounts, "lastUsed", true, NOW_SEC))).toEqual(["c", "b", "a"]);
    expect(ids(sortAccounts(accounts, "lastUsed", false, NOW_SEC))).toEqual(["b", "c", "a"]);
  });
});

describe("trialExpiry", () => {
  const nowMs = NOW_SEC * 1000;
  it("labels expired, today, days left and far-off expiries", () => {
    expect(trialExpiry(0, nowMs)).toBeNull();
    expect(trialExpiry(NOW_SEC - DAY, nowMs)).toEqual({ kind: "expired" });
    // Under a day past the expiry is expired too; under a day ahead is today.
    expect(trialExpiry(NOW_SEC - 3600, nowMs)).toEqual({ kind: "expired" });
    expect(trialExpiry(NOW_SEC + 5 * 3600, nowMs)).toEqual({ kind: "today" });
    expect(trialExpiry(NOW_SEC, nowMs)).toEqual({ kind: "today" });
    expect(trialExpiry(NOW_SEC + 3 * DAY, nowMs)).toEqual({ kind: "days", days: 3 });
    expect(trialExpiry(NOW_SEC + 7 * DAY, nowMs)).toEqual({ kind: "days", days: 7 });
    expect(trialExpiry(NOW_SEC + 10 * DAY, nowMs)).toBeNull();
  });
});

describe("tokenExpiry", () => {
  it("handles the boundaries", () => {
    expect(tokenExpiry(0, NOW_SEC)).toEqual({ kind: "none" });
    expect(tokenExpiry(NOW_SEC, NOW_SEC)).toEqual({ kind: "expired" });
    expect(tokenExpiry(NOW_SEC - 5, NOW_SEC)).toEqual({ kind: "expired" });
    expect(tokenExpiry(NOW_SEC + 59, NOW_SEC)).toEqual({ kind: "left", seconds: 59 });
    expect(tokenExpiry(NOW_SEC + DAY, NOW_SEC)).toEqual({ kind: "left", seconds: DAY });
  });
});

describe("formatTokenExpiry", () => {
  const left = (seconds: number) => formatTokenExpiry({ kind: "left", seconds }, t, "en");

  it("reads like every other duration, in its two largest units", () => {
    expect(left(45)).toBe("45s");
    expect(left(17 * 60 + 30)).toBe("17m");
    expect(left(5 * 3600 + 12 * 60 + 59)).toBe("5h 12m");
    expect(left(3600)).toBe("1h");
    expect(left(3 * DAY + 4 * 3600 + 5 * 60)).toBe("3d 4h");
  });

  it("writes a dash without a token and a word once it expired", () => {
    expect(formatTokenExpiry({ kind: "none" }, t, "en")).toBe("—");
    expect(formatTokenExpiry({ kind: "expired" }, t, "en")).toBe("time.expired");
  });
});

describe("usagePercent / creditTone", () => {
  it("clamps the fraction to 0..100", () => {
    expect(usagePercent(0.4567)).toBeCloseTo(45.67);
    expect(usagePercent(1.4)).toBe(100);
    expect(usagePercent(-1)).toBe(0);
  });

  it("warns over 70 and is destructive over 90", () => {
    expect(creditTone(70)).toBe("default");
    expect(creditTone(70.1)).toBe("warning");
    expect(creditTone(90)).toBe("warning");
    expect(creditTone(90.1)).toBe("destructive");
  });
});

describe("proxyDisplayUrl", () => {
  it("drops the password and keeps the user name", () => {
    expect(proxyDisplayUrl("socks5://user:p%40ss@127.0.0.1:1080")).toBe(
      "socks5://user@127.0.0.1:1080",
    );
    expect(proxyDisplayUrl("http://:secret@proxy:3128")).toBe("http://@proxy:3128");
  });

  it("leaves a URL without credentials as it is", () => {
    expect(proxyDisplayUrl("socks5h://host:1080")).toBe("socks5h://host:1080");
    expect(proxyDisplayUrl("http://user@proxy:3128")).toBe("http://user@proxy:3128");
  });
});

describe("hasMaskedProxyPassword", () => {
  it("spots the mask the server sends for a saved password", () => {
    expect(hasMaskedProxyPassword("socks5://user:********@127.0.0.1:1080")).toBe(true);
    expect(hasMaskedProxyPassword("socks5://user@127.0.0.1:1080")).toBe(false);
    expect(hasMaskedProxyPassword("")).toBe(false);
  });
});

describe("isValidMachineId / isValidProxyUrl", () => {
  it("accepts empty, a UUID in any case and 32 hex characters", () => {
    expect(isValidMachineId("")).toBe(true);
    expect(isValidMachineId("8F14E45F-CEEA-467F-A0E6-B5C2D9A1F3E7")).toBe(true);
    expect(isValidMachineId("8f14e45fceea467fa0e6b5c2d9a1f3e7")).toBe(true);
    expect(isValidMachineId("8f14e45f-ceea-467f-a0e6")).toBe(false);
    expect(isValidMachineId("zz14e45fceea467fa0e6b5c2d9a1f3e7")).toBe(false);
    expect(isValidMachineId("8f14e45fceea467fa0e6b5c2d9a1f3e7a")).toBe(false);
  });

  it("accepts empty and the four proxy schemes only", () => {
    expect(isValidProxyUrl("")).toBe(true);
    expect(isValidProxyUrl("socks5://127.0.0.1:1080")).toBe(true);
    expect(isValidProxyUrl("socks5h://host:1080")).toBe(true);
    expect(isValidProxyUrl("http://proxy:3128")).toBe(true);
    expect(isValidProxyUrl("https://proxy:443")).toBe(true);
    expect(isValidProxyUrl("ftp://proxy")).toBe(false);
    expect(isValidProxyUrl("127.0.0.1:1080")).toBe(false);
  });

  it("needs a host and a port in range, as the server does", () => {
    expect(isValidProxyUrl("http://proxy.example.com")).toBe(true);
    expect(isValidProxyUrl("socks5://user:********@[::1]:1080")).toBe(true);
    expect(isValidProxyUrl("http://u:p%40ss@10.0.0.1:3128/")).toBe(true);
    expect(isValidProxyUrl("http://")).toBe(false);
    expect(isValidProxyUrl("http://127.0.0.1:99999")).toBe(false);
    expect(isValidProxyUrl("http://exa mple.com:80")).toBe(false);
    expect(isValidProxyUrl("http://1.2.3.4:8080:9")).toBe(false);
    expect(isValidProxyUrl("http://[1.2.3.4:8080]:9")).toBe(false);
    expect(isValidProxyUrl("socks5://127.0.0.1")).toBe(false);
    expect(isValidProxyUrl("http://host:8080/path")).toBe(false);
  });
});

describe("buildCopyJson", () => {
  const full = (overrides: Partial<AccountFull>): AccountFull => ({
    ...makeAccountFull(makeAccount()),
    clientId: "cid",
    clientSecret: "secret",
    accessToken: "access",
    refreshToken: "refresh",
    ...overrides,
  });

  it("returns the API key, region and method for api_key accounts", () => {
    expect(
      buildCopyJson(full({ authMethod: "api_key", kiroApiKey: "ksk_abc", region: "eu-central-1" })),
    ).toEqual({ kiroApiKey: "ksk_abc", region: "eu-central-1", authMethod: "api_key" });
    expect(buildCopyJson(full({ authMethod: "api_key", kiroApiKey: "" })).kiroApiKey).toBe(
      "access",
    );
  });

  it("returns the OIDC fields for external_idp accounts", () => {
    const value = buildCopyJson(
      full({
        authMethod: "external_idp",
        provider: "AzureAD",
        userId: "user-1",
        profileArn: "arn:x",
        tokenEndpoint: "https://login/token",
        issuerUrl: "https://login",
        scopes: "openid",
      }),
    );
    expect(value).toEqual({
      clientId: "cid",
      accessToken: "access",
      refreshToken: "refresh",
      authMethod: "external_idp",
      provider: "AzureAD",
      userId: "user-1",
      profileArn: "arn:x",
      tokenEndpoint: "https://login/token",
      issuerUrl: "https://login",
      scopes: "openid",
    });
    expect(Object.keys(value)).not.toContain("clientSecret");
  });

  it("returns client, token, provider and region fields for every other account", () => {
    expect(
      buildCopyJson(full({ authMethod: "idc", provider: "Enterprise", region: "eu-west-1" })),
    ).toEqual({
      clientId: "cid",
      clientSecret: "secret",
      accessToken: "access",
      refreshToken: "refresh",
      provider: "Enterprise",
      region: "eu-west-1",
    });
  });

  it("copies an IdC sign-in outside us-east-1 so the import keeps its region", () => {
    const item = JSON.parse(
      JSON.stringify(
        buildCopyJson(full({ authMethod: "idc", provider: "Enterprise", region: "eu-west-1" })),
      ),
    );
    expect(mapCredential(item)).toMatchObject({
      kind: "request",
      payload: { authMethod: "idc", provider: "Enterprise", region: "eu-west-1" },
    });
  });

  it("copies a GitHub social sign-in so the import keeps its provider", () => {
    const item = JSON.parse(
      JSON.stringify(
        buildCopyJson(
          full({ authMethod: "social", provider: "Github", clientId: "", clientSecret: "" }),
        ),
      ),
    );
    expect(mapCredential(item)).toMatchObject({
      kind: "request",
      payload: { authMethod: "social", provider: "Github" },
    });
  });
});

describe("buildExportCopy", () => {
  it("keeps only the credentials a client needs, with the region an IdC refresh goes to", () => {
    const credentials = {
      csrfToken: "",
      expiresAt: 0,
      clientId: "cid",
      clientSecret: "secret",
      accessToken: "access",
      refreshToken: "refresh",
    };
    const data = {
      version: "2.1.0",
      exportedAt: 0,
      groups: [],
      tags: [],
      accounts: [
        {
          credentials: { ...credentials, authMethod: "api_key", accessToken: "ksk_1", region: "r" },
        },
        {
          credentials: {
            ...credentials,
            authMethod: "IdC",
            provider: "Enterprise",
            region: "eu-west-1",
          },
        },
        {
          userId: "uid",
          profileArn: "arn:profile",
          credentials: {
            ...credentials,
            clientSecret: undefined,
            authMethod: "external_idp",
            provider: "AzureAD",
            tokenEndpoint: "https://login.microsoftonline.com/t/oauth2/v2.0/token",
            issuerUrl: "https://login.microsoftonline.com/t/v2.0",
            scopes: "openid offline_access",
          },
        },
      ],
    } as unknown as ExportData;
    expect(buildExportCopy(data)).toEqual([
      { kiroApiKey: "ksk_1", region: "r", authMethod: "api_key" },
      {
        clientId: "cid",
        clientSecret: "secret",
        accessToken: "access",
        refreshToken: "refresh",
        provider: "Enterprise",
        region: "eu-west-1",
      },
      {
        clientId: "cid",
        accessToken: "access",
        refreshToken: "refresh",
        authMethod: "external_idp",
        provider: "AzureAD",
        userId: "uid",
        profileArn: "arn:profile",
        tokenEndpoint: "https://login.microsoftonline.com/t/oauth2/v2.0/token",
        issuerUrl: "https://login.microsoftonline.com/t/v2.0",
        scopes: "openid offline_access",
      },
    ]);
  });

  it("copies a Microsoft sign-in so the credentials import maps it back to Microsoft", () => {
    const data = {
      version: "2.1.0",
      exportedAt: 0,
      groups: [],
      tags: [],
      accounts: [
        {
          userId: "uid",
          credentials: {
            csrfToken: "",
            expiresAt: 0,
            clientId: "cid",
            accessToken: "access",
            refreshToken: "refresh",
            authMethod: "external_idp",
            provider: "AzureAD",
            tokenEndpoint: "https://login.microsoftonline.com/t/oauth2/v2.0/token",
          },
        },
      ],
    } as unknown as ExportData;
    const [item] = JSON.parse(JSON.stringify(buildExportCopy(data)));
    expect(mapCredential(item)).toMatchObject({
      kind: "request",
      payload: { authMethod: "external_idp", refreshToken: "refresh", clientId: "cid" },
    });
  });
});

describe("sortModels", () => {
  it("puts auto first, then sorts by credit multiplier", () => {
    const models: ModelInfo[] = [
      makeModelInfo({ modelId: "claude-opus-5", rateMultiplier: 2.2 }),
      makeModelInfo({ modelId: "claude-haiku-4.5", rateMultiplier: 0.4 }),
      makeModelInfo({ modelId: "claude-sonnet-4.6", rateMultiplier: 0 }),
      makeModelInfo({ modelId: "auto", rateMultiplier: 1 }),
    ];
    expect(sortModels(models).map((m) => m.modelId)).toEqual([
      "auto",
      "claude-haiku-4.5",
      "claude-sonnet-4.6",
      "claude-opus-5",
    ]);
  });
});

describe("formatCreditAmount", () => {
  it("groups thousands and keeps at most one decimal", () => {
    expect(formatCreditAmount(1488.92, "en")).toBe("1,488.9");
    expect(formatCreditAmount(9200, "en")).toBe("9,200");
    expect(formatCreditAmount(312.48, "en")).toBe("312.5");
    expect(formatCreditAmount(0, "en")).toBe("0");
  });

  it("shows a tiny non-zero amount as <0.1, not as 0", () => {
    expect(formatCreditAmount(0.0001, "en")).toBe("<0.1");
    expect(formatCreditAmount(0.04, "pt-BR")).toBe("<0,1");
    expect(formatCreditAmount(0.05, "en")).toBe("0.1");
  });

  it("treats a non-number as zero", () => {
    expect(formatCreditAmount(Number.NaN, "en")).toBe("0");
  });
});

describe("formatResetDate", () => {
  it("formats a calendar day as a medium date, in UTC", () => {
    expect(formatResetDate("2026-12-01", "en")).toBe("Dec 1, 2026");
  });

  it("shows a dash for an empty date and keeps unparsable text", () => {
    expect(formatResetDate("", "en")).toBe("—");
    expect(formatResetDate("soon", "en")).toBe("soon");
  });
});

describe("planLabel", () => {
  it("uses the list badge label for a known plan, not the raw server title", () => {
    const account = {
      subscriptionType: "Q_DEVELOPER_STANDALONE_PRO",
      subscriptionTitle: "KIRO PRO",
    };
    expect(planLabel(account, t)).toBe("subscription.pro");
  });

  it("falls back to the server title for an unknown plan", () => {
    const account = { subscriptionType: "ENTERPRISE_X", subscriptionTitle: "Kiro Team" };
    expect(planLabel(account, t)).toBe("Kiro Team");
  });
});

describe("statusGroup / statusFilterGroup", () => {
  it("puts every problem status under attention and keeps active and disabled apart", () => {
    expect(statusGroup("active")).toBe("active");
    expect(statusGroup("disabled")).toBe("disabled");
    for (const status of ["banned", "suspended", "noToken", "outOfCredits", "expired"] as const) {
      expect(statusGroup(status)).toBe("attention");
    }
  });

  it("maps a status filter to its tab, so an old single-status link opens Needs attention", () => {
    expect(statusFilterGroup(undefined)).toBeUndefined();
    expect(statusFilterGroup("attention")).toBe("attention");
    expect(statusFilterGroup("expired")).toBe("attention");
    expect(statusFilterGroup("active")).toBe("active");
  });
});

describe("describeFailures", () => {
  // The real English text, so the list separator and the "name: reason" form are checked too.
  const tp = (key: string, params?: TParams) => translate("en", "accounts", key, params);
  const nameOf = (id: string) => `name-${id}`;

  it("is empty when nothing failed", () => {
    expect(describeFailures([{ id: "a", ok: true }], nameOf, tp)).toBe("");
    expect(describeFailures(undefined, nameOf, tp)).toBe("");
  });

  it("names the first failures with their reason, then counts the rest", () => {
    const results = [
      { id: "a", ok: false, error: "token expired" },
      { id: "b", ok: true },
      { id: "c", ok: false, status: "not_found" as const },
      { id: "d", ok: false },
      { id: "e", ok: false, error: "x" },
      { id: "f", ok: false, error: "y" },
    ];
    expect(describeFailures(results, nameOf, tp)).toBe(
      "name-a: token expired; name-c: Account not found; name-d; and 2 more",
    );
  });

  it("shows an error shared by several accounts once", () => {
    const results = [
      { id: "a", ok: false, error: "token expired" },
      { id: "b", ok: false, error: "rate limited" },
      { id: "c", ok: false, error: "token expired" },
      { id: "d", ok: false },
      { id: "e", ok: false },
      { id: "f", ok: false, error: "token expired" },
      { id: "g", ok: false, error: "x" },
      { id: "h", ok: false, error: "x" },
    ];
    expect(describeFailures(results, nameOf, tp)).toBe(
      "name-a and 2 more: token expired; name-b: rate limited; name-d; and 3 more",
    );
  });

  it("shows a row's code in the UI language, not the server's English", () => {
    const tz = (key: string, params?: TParams) => translate("zh", "accounts", key, params);
    const results = [
      {
        id: "a",
        ok: false,
        error: "token refresh failed: invalid_grant",
        code: "token_refresh_failed" as const,
        detail: "invalid_grant",
      },
      { id: "b", ok: false, error: "Account not found", status: "not_found" as const },
    ];
    const text = describeFailures(results, nameOf, tz);
    expect(text).toContain(
      tz("batch.failureItem", {
        name: "name-a",
        reason: "无法刷新该账号的 Token。（详情：invalid_grant）",
      }),
    );
    expect(text).toContain(
      tz("batch.failureItem", { name: "name-b", reason: tz("batch.notFound") }),
    );
    expect(text).not.toMatch(/token refresh failed|Account not found/);
  });
});
