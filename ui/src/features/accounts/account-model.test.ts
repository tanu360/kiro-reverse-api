import { describe, expect, it } from "vitest";
import {
  type CredentialSource,
  mapCredential,
} from "@/features/add-account/lib/credentials-mapping";
import type {
  AccountFilterOption,
  AccountFull,
  ExportAccount,
  ExportData,
  ModelInfo,
} from "@/lib/api/types";
import { type TParams, translate } from "@/lib/i18n";
import { makeAccount, makeAccountFull, makeModelInfo } from "@/lib/mocks/fixtures";
import {
  accountStatus,
  authKey,
  bonusCreditsLeft,
  buildCopyJson,
  buildExportCopy,
  creditTone,
  describeFailures,
  type FilterDimension,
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
  matchesQuery,
  planLabel,
  proxyDisplayUrl,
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

const t = (key: string) => key;

const NOW_SEC = 1_800_000_000;
const DAY = 86_400;

describe("subscriptionTier / subscriptionLabel", () => {
  it("checks POWER before PRO_PLUS before PRO_MAX before PRO", () => {
    expect(subscriptionTier("Q_DEVELOPER_STANDALONE_POWER")).toBe("power");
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

  it("keeps an account past its plan credits active while a bonus has credits left (config/credit_limit.go)", () => {
    const bonus = {
      code: "c#0",
      type: "FIRST_UPGRADE_TRIAL",
      name: "Trial credits",
      usageCurrent: 100,
      usageLimit: 500,
      status: "ACTIVE",
      expiresAt: NOW_SEC + 60,
    };
    const spent = { usageLimit: 50, usageCurrent: 50 };
    expect(status({ ...spent, bonuses: [bonus] })).toBe("active");
    expect(status({ ...spent, bonuses: [{ ...bonus, expiresAt: 0 }] })).toBe("active");
    expect(status({ ...spent, bonuses: [{ ...bonus, usageCurrent: 500 }] })).toBe("outOfCredits");
    expect(status({ ...spent, bonuses: [{ ...bonus, expiresAt: NOW_SEC }] })).toBe("outOfCredits");
    expect(status({ ...spent, bonuses: [{ ...bonus, status: "EXPIRED" }] })).toBe("outOfCredits");
    expect(bonusCreditsLeft([bonus, { ...bonus, code: "c#1", usageCurrent: 450 }], NOW_SEC)).toBe(
      450,
    );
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
    expect(status({ banStatus: "DISABLED", enabled: false })).toBe("disabled");
    expect(status({ banStatus: "DISABLED", enabled: true })).toBe("disabled");
    expect(status({ banStatus: "DISABLED", enabled: false, hasToken: false })).toBe("noToken");
  });
});

describe("filter values and search", () => {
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
  it("names and orders the server's filter values, statuses worst first", () => {
    const option = (value: string, label = value, count = 1) => ({ value, label, count });
    const labels = (dimension: FilterDimension, ...values: AccountFilterOption[]) =>
      filterOptions(values, dimension, t).map((o) => `${o.value}: ${o.label} (${String(o.count)})`);
    expect(labels("status", option("active"), option("disabled", "", 2), option("banned"))).toEqual(
      ["banned: health.banned (1)", "disabled: health.disabled (2)", "active: health.active (1)"],
    );
    expect(labels("enabled", option("off", "off", 4), option("on"))).toEqual([
      "on: filter.enabledOn (1)",
      "off: filter.enabledOff (4)",
    ]);
    expect(
      labels("plan", option("proPlus", "KIRO PRO+"), option("KIRO_TEAM", "Kiro Team")),
    ).toEqual(["KIRO_TEAM: Kiro Team (1)", "proPlus: subscription.proPlus (1)"]);
    expect(labels("auth", option("okta", "Okta"), option("enterprise", "idc"))).toEqual([
      "enterprise: auth.enterprise (1)",
      "okta: Okta (1)",
    ]);
    expect(labels("tag", option("team-a", "Team-A"), option("backup"))).toEqual([
      "backup: backup (1)",
      "team-a: Team-A (1)",
    ]);
  });

  it("searches the email, nickname, notes and tags, ignoring case", () => {
    const account = makeAccount({
      email: "Dana@Example.com",
      nickname: "Primary",
      notes: "Owner: Ops\nrotate in May",
      tags: ["Team-A"],
    });
    for (const query of ["", "dana@", "PRIM", "  example  ", "ROTATE", "team-a"]) {
      expect(matchesQuery(account, query)).toBe(true);
    }
    expect(matchesQuery(account, "bob")).toBe(false);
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

  it("knows which accounts are banned, and that DISABLED is not a ban", () => {
    expect(isBanned(accounts[2])).toBe(true);
    expect(isBanned(accounts[3])).toBe(true);
    expect(isBanned(accounts[0])).toBe(false);
    expect(isBanned(accounts[4])).toBe(false);
    expect(isHeld(accounts[4])).toBe(true);
  });
});

describe("trialExpiry", () => {
  const nowMs = NOW_SEC * 1000;
  it("labels expired, today, days left and far-off expiries", () => {
    expect(trialExpiry(0, nowMs)).toBeNull();
    expect(trialExpiry(NOW_SEC - DAY, nowMs)).toEqual({ kind: "expired" });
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
    ) as CredentialSource;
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
    ) as CredentialSource;
    expect(mapCredential(item)).toMatchObject({
      kind: "request",
      payload: { authMethod: "social", provider: "Github" },
    });
  });
});

function exportedAccount(
  account: Pick<ExportAccount, "credentials"> & Partial<ExportAccount>,
): ExportAccount {
  return {
    id: "a",
    email: "a@example.com",
    idp: "",
    subscription: { type: "Free" },
    usage: { current: 0, limit: 0, percentUsed: 0, lastUpdated: 0 },
    tags: [],
    status: "active",
    createdAt: 0,
    lastUsedAt: 0,
    ...account,
  };
}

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
    const data: ExportData = {
      version: "2.1.0",
      exportedAt: 0,
      groups: [],
      tags: [],
      accounts: [
        exportedAccount({
          credentials: { ...credentials, authMethod: "api_key", accessToken: "ksk_1", region: "r" },
        }),
        exportedAccount({
          credentials: {
            ...credentials,
            authMethod: "IdC",
            provider: "Enterprise",
            region: "eu-west-1",
          },
        }),
        exportedAccount({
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
        }),
      ],
    };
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
    const data: ExportData = {
      version: "2.1.0",
      exportedAt: 0,
      groups: [],
      tags: [],
      accounts: [
        exportedAccount({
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
        }),
      ],
    };
    const [item] = JSON.parse(JSON.stringify(buildExportCopy(data))) as CredentialSource[];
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
