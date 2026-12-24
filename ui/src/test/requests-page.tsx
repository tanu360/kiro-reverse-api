import { screen, waitFor, within } from "@testing-library/react";
import { http } from "msw";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { apiUrl } from "@/lib/mocks/http";
import { mockServer } from "@/lib/mocks/node";
import { noop } from "@/lib/utils";
// Preload the lazy account sheet: a cold import took over 5s on CI and failed the test.
import "@/features/accounts/account-detail-sheet";

export const RECENT_REQUESTS = apiUrl("/observe/recent-requests");

export function recordRequests(): URLSearchParams[] {
  const seen: URLSearchParams[] = [];
  mockServer.use(
    http.get(RECENT_REQUESTS, ({ request }) => {
      const params = new URL(request.url).searchParams;
      if (params.get("pageSize") !== "1") seen.push(params);
    }),
  );
  return seen;
}

export function statusTabs(): HTMLElement {
  return screen.getByRole("tablist", { name: "Status" });
}

export function last(seen: URLSearchParams[]): URLSearchParams {
  const params = seen.at(-1);
  if (!params) throw new Error("no request recorded");
  return params;
}

export function bodyRows(): HTMLElement[] {
  return within(screen.getByRole("table")).getAllByRole("row").slice(1);
}

export async function waitForRows(count = 25): Promise<void> {
  await waitFor(() => {
    expect(bodyRows()).toHaveLength(count);
  });
}

export function setUpRequestsPage(): void {
  // jsdom lacks window.scrollTo, which the router calls; restoreMocks undoes this per test.
  beforeEach(() => {
    vi.spyOn(window, "scrollTo").mockImplementation(noop);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
}
