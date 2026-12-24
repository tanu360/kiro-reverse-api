import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, expect, vi } from "vitest";
import { USER_API_BASE } from "@/lib/api/user-panel";
import { setUserToken } from "@/lib/auth/user-session";
import { mockServer } from "@/lib/mocks/node";
import { renderApp } from "@/test/render";

export const TOKEN = "t".repeat(64);

export const NOW = Math.floor(Date.now() / 1000);

export type Body = Record<string, unknown>;

type Resolver = (request: Request) => Response | Promise<Response>;

type Answer = Body | Resolver;

export function keyBody(patch: Body = {}): Body {
  return {
    id: "key-1",
    name: "edge",
    keyMasked: "sk-abc****wxyz",
    enabled: true,
    expired: false,
    createdAt: NOW - 30 * 86_400,
    lastUsedAt: NOW - 300,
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

export function totals(patch: Body = {}): Body {
  return {
    requests: 0,
    succeeded: 0,
    failed: 0,
    inTokens: 0,
    outTokens: 0,
    tokens: 0,
    credits: 0,
    ...patch,
  };
}

export function usageBody(entry: Body | null = totals(), sum: Body = entry ?? totals()): Body {
  const buckets = Array.from({ length: 24 }, (_, index) => NOW - (23 - index) * 3600);
  return {
    range: "24h",
    bucket: "hour",
    bucketSeconds: 3600,
    tzOffset: 0,
    from: buckets[0],
    to: NOW + 3600,
    nowUnix: NOW,
    buckets,
    totals: sum,
    keys: entry
      ? [{ id: "key-1", kind: "key", totals: entry, series: buckets.map(() => totals()) }]
      : [],
  };
}

export function breakdownBody(models: Body[] = []): Body {
  return { ref: "key-1", range: "24h", from: NOW - 86_400, to: NOW, models, accounts: [] };
}

export function row(patch: Body = {}): Body {
  return {
    ts: NOW - 60,
    model: "claude-sonnet-4.5",
    endpoint: "claude",
    inTokens: 1000,
    outTokens: 200,
    totalTokens: 1200,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    credits: 0.05,
    success: true,
    status: 200,
    durationMs: 1500,
    errorType: "",
    requestId: `req_${Math.random().toString(16).slice(2)}`,
    ...patch,
  };
}

export function requestsBody(rows: Body[] = [], total = rows.length): Body {
  return { requests: rows, total, page: 1, pageSize: 10 };
}

function reply(answer: Answer): Resolver {
  return typeof answer === "function" ? answer : () => HttpResponse.json(answer);
}

export function serve(
  answers: { key?: Answer; usage?: Answer; breakdown?: Answer; requests?: Answer } = {},
): string[] {
  const tokens: string[] = [];
  const track =
    (answer: Answer) =>
    ({ request }: { request: Request }) => {
      tokens.push(request.headers.get("X-User-Token") ?? "");
      return reply(answer)(request);
    };
  mockServer.use(
    http.get(`${USER_API_BASE}/key`, track(answers.key ?? keyBody())),
    http.get(`${USER_API_BASE}/usage`, track(answers.usage ?? usageBody())),
    http.get(`${USER_API_BASE}/usage/breakdown`, track(answers.breakdown ?? breakdownBody())),
    http.get(`${USER_API_BASE}/requests`, track(answers.requests ?? requestsBody())),
    http.delete(`${USER_API_BASE}/session`, () => new HttpResponse(null, { status: 204 })),
  );
  return tokens;
}

export async function renderPanel(heading = "edge", lang?: "en" | "ja" | "vi") {
  setUserToken(TOKEN, false);
  const result = await renderApp("/user", { authed: false, lang });
  await screen.findByRole("heading", { level: 1, name: heading });
  return result;
}

export function region(name: string): HTMLElement {
  return screen.getByRole("region", { name });
}

export async function tableRows(): Promise<HTMLElement[]> {
  const table = await screen.findByRole("table", { name: "Recent requests" });
  await waitFor(() => {
    expect(within(table).getAllByRole("row").length).toBeGreaterThan(1);
  });
  return within(table).getAllByRole("row").slice(1);
}

export function setUpUserPanelEdge(): void {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
}
