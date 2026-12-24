import { screen, within } from "@testing-library/react";
import { http } from "msw";
import { afterEach, expect, type MockInstance } from "vitest";
import type { AccountsPage } from "@/lib/api/types";
import { apiUrl } from "@/lib/mocks/http";
import { mockServer } from "@/lib/mocks/node";
import { mockViewportWidth } from "@/test/match-media";
import { renderApp } from "@/test/render";

export const DANA = "dana.whitfield@northwind-labs.com";

export const DANA_MASKED = "da***@no***.com";

export const NO_ACCOUNTS_PAGE: AccountsPage = {
  accounts: [],
  total: 0,
  page: 1,
  pageSize: 25,
  allAccounts: 0,
  inRotation: 0,
  filters: { status: [], plan: [], auth: [], region: [], enabled: [], tag: [] },
};

export function captureBodies(method: "post" | "put" | "delete", path: string): unknown[] {
  const bodies: unknown[] = [];
  mockServer.use(
    http[method](apiUrl(path), async ({ request }) => {
      bodies.push(method === "delete" ? null : await request.clone().json());
      return undefined;
    }),
  );
  return bodies;
}

export async function renderAccounts(path = "/accounts") {
  const view = await renderApp(path);
  const table = await screen.findByRole("table", { name: "Accounts" });
  await within(table).findByText(DANA_MASKED);
  return { ...view, table };
}

export async function expectAnnounced(text: string | RegExp): Promise<void> {
  const line = await screen.findByText(text);
  expect(line.closest('[data-slot="live-announcer"]')).not.toBeNull();
}

export async function cardNotice(): Promise<HTMLElement> {
  const card = screen.getByRole("main").querySelector('[data-slot="data-table-card-body"]');
  return within(card as HTMLElement).findByRole("alert");
}

export function bodyRows(table: HTMLElement): HTMLElement[] {
  return within(table).getAllByRole("row").slice(1);
}

const spies: MockInstance[] = [];

export function mockViewport(width: number): void {
  spies.push(mockViewportWidth(width));
}

export async function renderCards(path = "/accounts") {
  const view = await renderApp(path);
  const list = await screen.findByRole("list", { name: "Accounts" });
  await within(list).findByText(DANA_MASKED);
  return { ...view, list };
}

export function setUpAccountsPage(): void {
  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
  });
}
