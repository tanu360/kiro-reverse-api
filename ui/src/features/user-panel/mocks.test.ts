import { beforeEach, describe, expect, it } from "vitest";
import {
  getUserKey,
  getUserRequests,
  getUserUsage,
  getUserUsageBreakdown,
  signInWithKey,
} from "@/lib/api/user-panel";
import { setSession } from "@/lib/auth/session";
import { mockDb } from "@/lib/mocks/db";
import { DEMO_KEYS, type DemoKeyId, resetUserPanelMock } from "./mocks";

beforeEach(() => {
  resetUserPanelMock();
  setSession({ token: "mock-admin", expiresAt: 0, remember: false });
});

function demoValue(id: DemoKeyId): string {
  const found = DEMO_KEYS.find((demo) => demo.id === id);
  if (!found) throw new Error(`no demo key ${id}`);
  return found.key;
}

async function demo(id: DemoKeyId) {
  await signInWithKey(demoValue(id), false);
  return getUserKey();
}

const nowSec = () => Date.now() / 1000;

describe("user panel mock demo keys", () => {
  it("active: everyday traffic over several models, a few failures, cache tokens", async () => {
    const view = await demo("active");
    expect(view).toMatchObject({
      name: "Web app",
      enabled: true,
      expired: false,
      expiresAt: 0,
      tokenLimit: 50_000_000,
      creditLimit: 1_500,
      callLimit: 0,
      rpmLimit: 0,
      allowedModels: [],
      keysRequired: true,
    });
    expect(view.tokensUsed / view.tokenLimit).toBeGreaterThan(0.05);
    expect(view.tokensUsed / view.tokenLimit).toBeLessThan(0.6);
    expect(view.lastUsedAt).toBeGreaterThan(nowSec() - 3600);
    expect((await getUserUsage("24h", 0)).totals.requests).toBeGreaterThan(30);
    expect((await getUserUsageBreakdown("30d", 0)).models.length).toBeGreaterThanOrEqual(5);
    const all = await getUserRequests({ pageSize: 100 });
    const failed = await getUserRequests({ status: "error", pageSize: 100 });
    expect(failed.total).toBeGreaterThan(3);
    expect(failed.total / all.total).toBeLessThan(0.1);
    expect(new Set(failed.requests.map((row) => row.errorType)).size).toBeGreaterThan(2);
    expect(all.requests.some((row) => row.cacheReadTokens > 0)).toBe(true);
    expect(all.requests.some((row) => row.cacheWriteTokens > 0)).toBe(true);
    for (const row of all.requests) {
      expect(row.cacheReadTokens + row.cacheWriteTokens).toBeLessThanOrEqual(row.inTokens);
    }
  });

  it("open server: keysRequired is off for that key only", async () => {
    expect((await demo("openServer")).keysRequired).toBe(false);
    expect((await demo("active")).keysRequired).toBe(true);
    mockDb.settings.requireApiKey = false;
    await signInWithKey(mockDb.apiKeys[0].key, false);
    expect((await getUserKey()).keysRequired).toBe(false);
    expect((await demo("active")).keysRequired).toBe(true);
  });
});
