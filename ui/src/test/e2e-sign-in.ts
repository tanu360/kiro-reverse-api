import { expect, type Page } from "@playwright/test";

const FIRST_RUN_PASSWORD = "12345678";

// A fresh mock opens /login, then moves to /setup: a click before that is lost with the old form.
export async function signIn(page: Page, path = "/"): Promise<void> {
  await page.route("https://raw.githubusercontent.com/**", (route) => route.abort());
  await page.goto(path);
  await page.waitForURL(/\/setup/);
  const password = page.locator('input[type="password"]');
  await expect(password).toHaveValue(FIRST_RUN_PASSWORD);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => url.pathname === "/");
  await expect(password).toBeHidden();
  await expect(page.locator("main#main")).toBeVisible();
}
