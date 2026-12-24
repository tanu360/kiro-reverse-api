import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { resetUserPanelMock } from "@/features/user-panel/mocks";
import { signInWithKey, USER_API_BASE, type UserKey, type UserRequest } from "@/lib/api/user-panel";
import { mockDb, mockNowUnix } from "@/lib/mocks/db";
import { mockServer } from "@/lib/mocks/node";
import { renderApp } from "@/test/render";

type StoredKey = (typeof mockDb.apiKeys)[number];

export const adminCalls: string[] = [];

export async function signIn(patch: Partial<StoredKey> = {}): Promise<StoredKey> {
  const stored = mockDb.apiKeys[0];
  Object.assign(stored, patch);
  await signInWithKey(stored.key, false);
  return stored;
}

export async function renderPanel() {
  const result = await renderApp("/user", { authed: false });
  await screen.findByRole("heading", { level: 1, name: "team-a" });
  return result;
}

export function request(index: number): UserRequest {
  const failed = index % 5 === 4;
  return {
    ts: mockNowUnix() - index * 60,
    model: failed ? "claude-failing" : `claude-model-${String(index)}`,
    endpoint: "claude",
    client: index % 2 === 0 ? "claude-code" : "",
    inTokens: 1200,
    outTokens: 300,
    totalTokens: 1500,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    credits: failed ? 0 : 0.05,
    success: !failed,
    status: failed ? 429 : 200,
    durationMs: index === 0 ? 4_500_000 : 2_000,
    errorType: failed ? "rate_limit" : "",
    requestId: `req_${String(index)}`,
    tries: failed ? 3 : 1,
  };
}

export function serveRequests(newest: Partial<UserRequest> = {}): URLSearchParams[] {
  const seen: URLSearchParams[] = [];
  const all = Array.from({ length: 23 }, (_, index) => request(index));
  Object.assign(all[0], newest);
  const failed = all.filter((row) => !row.success).length;
  mockServer.use(
    http.get(`${USER_API_BASE}/requests`, ({ request: req }) => {
      const params = new URL(req.url).searchParams;
      seen.push(params);
      const status = params.get("status");
      const page = Number(params.get("page"));
      const pageSize = Number(params.get("pageSize"));
      const sort = params.get("sort") === "model" ? "model" : "time";
      const order = params.get("order") === "asc" ? "asc" : "desc";
      const rows = (
        status === "error"
          ? all.filter((row) => !row.success)
          : status === "success"
            ? all.filter((row) => row.success)
            : all
      ).toSorted((a, b) => {
        const compare = sort === "model" ? a.model.localeCompare(b.model) : a.ts - b.ts;
        return order === "asc" ? compare : -compare;
      });
      return HttpResponse.json({
        requests: rows.slice((page - 1) * pageSize, page * pageSize),
        total: rows.length,
        page,
        pageSize,
        sort,
        order,
        counts: { all: all.length, succeeded: all.length - failed, failed },
      });
    }),
  );
  return seen;
}

export async function requestsTable(): Promise<HTMLElement> {
  const table = await screen.findByRole("table", { name: "Recent requests" });
  await waitFor(() => {
    expect(within(table).getAllByRole("row").length).toBeGreaterThan(1);
  });
  return table;
}

export function bodyRows(table: HTMLElement): HTMLElement[] {
  return within(table).getAllByRole("row").slice(1);
}

export function userKey(patch: Partial<UserKey> = {}): UserKey {
  return {
    id: "key-1",
    name: "",
    keyMasked: "sk-abc****wxyz",
    enabled: true,
    expired: false,
    createdAt: 0,
    lastUsedAt: 0,
    expiresAt: 0,
    tokenLimit: 0,
    tokensUsed: 0,
    creditLimit: 0,
    creditsUsed: 0,
    callLimit: 0,
    successfulCalls: 0,
    requestsCount: 0,
    rpmLimit: 0,
    allowedModels: [],
    keysRequired: true,
    ...patch,
  };
}

export function setUpUserPanel(): void {
  beforeEach(() => {
    resetUserPanelMock();
    mockDb.settings.requireApiKey = true;
    adminCalls.length = 0;
    mockServer.events.on("request:start", ({ request }) => {
      const { pathname } = new URL(request.url);
      if (pathname.startsWith("/admin/api")) adminCalls.push(`${request.method} ${pathname}`);
    });
  });

  afterEach(() => {
    mockServer.events.removeAllListeners();
    vi.restoreAllMocks();
  });
}
