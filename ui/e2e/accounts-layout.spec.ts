/// <reference lib="dom" />
import { expect, type Page, test } from "@playwright/test";

const PASSWORD = "12345678";
const ALWAYS = ["Account", "Status", "Usage", "Enabled"];
const REQUESTS = "Requests";
const LAST_USED = "Last used";
const EXPIRY = "Token expiry";

async function openAccounts(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("https://raw.githubusercontent.com/**", (route) => route.abort());
  await page.goto("/");
  await page.waitForURL(/\/(setup|login)/);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL(/^https?:\/\/[^/]+\/?$/);
  await page.goto("/accounts");
  await expect(page.locator("main#main h1")).toHaveText("Accounts");
  await page.evaluate(() => document.fonts.ready);
}

async function expectTable(page: Page) {
  const table = page.getByRole("table", { name: "Accounts" });
  await expect(table.locator("tbody tr:not([aria-hidden])").first()).toBeVisible();
  await expect(page.getByRole("list", { name: "Accounts" })).toHaveCount(0);
  const container = page.locator('[data-slot="table-container"]');
  const { scrollWidth, clientWidth } = await container.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1);
  const actions = table.locator("tbody tr:not([aria-hidden])").first().locator("td").last();
  const box = await actions.boundingBox();
  expect(box && box.x + box.width).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
  return table;
}

async function expectColumns(page: Page, shown: string[], hidden: string[]): Promise<void> {
  const table = await expectTable(page);
  for (const name of [...ALWAYS, ...shown]) {
    await expect(table.getByRole("columnheader", { name, exact: true })).toBeVisible();
  }
  for (const name of hidden) {
    await expect(table.getByRole("columnheader", { name, exact: true })).toBeHidden();
  }
}

const SIDEBAR_OPEN = [
  { width: 1024, shown: [], hidden: [REQUESTS, LAST_USED, EXPIRY] },
  { width: 1280, shown: [REQUESTS], hidden: [LAST_USED, EXPIRY] },
  { width: 1366, shown: [REQUESTS, LAST_USED], hidden: [EXPIRY] },
  { width: 1600, shown: [REQUESTS, LAST_USED, EXPIRY], hidden: [] },
];

for (const { width, shown, hidden } of SIDEBAR_OPEN) {
  test(`a ${String(width)} px window with the sidebar open shows the table and its columns`, async ({
    page,
  }) => {
    await openAccounts(page, width);
    await expect(page.locator('[data-slot="sidebar"][data-state="expanded"]')).toBeVisible();
    await expectColumns(page, shown, hidden);
  });
}

test("a tablet-portrait window (760 px, ~726 px list) still shows the table", async ({ page }) => {
  await openAccounts(page, 760);
  await expectColumns(page, [], [REQUESTS, LAST_USED, EXPIRY]);
});

test("a list narrower than 42rem (640 px window) shows cards", async ({ page }) => {
  await openAccounts(page, 640);
  await expect(page.getByRole("list", { name: "Accounts" })).toBeVisible();
  await expect(page.getByRole("table", { name: "Accounts" })).toHaveCount(0);
});
