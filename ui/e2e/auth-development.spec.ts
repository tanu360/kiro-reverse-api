/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { FIRST_RUN_STATE } from "../src/test/e2e";

test.use({ storageState: FIRST_RUN_STATE });

test("mock sign-in survives reloads and new tabs, and re-login returns to Accounts", async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);
  await page.route("https://raw.githubusercontent.com/**", (route) => route.abort());
  await page.goto("/accounts?plan=pro");
  await expect(page).toHaveURL(/\/setup\?redirect=/);
  await expect(page.getByRole("checkbox", { name: "Stay signed in" })).toBeChecked();
  await expect(page.locator('input[type="password"]')).toHaveValue("12345678");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/accounts\?plan=pro$/);
  await expect(page.getByRole("table", { name: "Accounts" })).toBeVisible();
  const fallback = await page.request.get("/admin/api/status", {
    headers: { "X-Admin-Token": "mock-probe" },
  });
  expect(fallback.status()).toBe(503);
  const body = (await fallback.json()) as { error: string };
  expect(body.error).toContain("Mock worker");
  await page.reload();
  await expect(page.getByRole("table", { name: "Accounts" })).toBeVisible();
  await expect(page).toHaveURL(/\/accounts\?plan=pro$/);

  const other = await context.newPage();
  await other.goto("/accounts");
  await expect(other.getByRole("table", { name: "Accounts" })).toBeVisible();
  await other.close();

  await page.evaluate(() => {
    localStorage.setItem("kiro_admin_token", "invalid-token");
  });
  await page.reload();
  await expect(page).toHaveURL(/\/login\?redirect=/);
  expect(new URL(page.url()).searchParams.get("redirect")).toBe("/accounts?plan=pro");
  await page.locator('input[type="password"]').fill("12345678");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/accounts\?plan=pro$/);
  await expect(page.getByRole("table", { name: "Accounts" })).toBeVisible();
});
