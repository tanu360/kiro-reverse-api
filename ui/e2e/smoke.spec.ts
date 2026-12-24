import { expect, test } from "@playwright/test";
import { FIRST_RUN_STATE, firstSignIn } from "../src/test/e2e";

test.use({ storageState: FIRST_RUN_STATE });

test("first visit goes to setup, signs in with the first-run password and stays signed in", async ({
  page,
}) => {
  await page.route("https://raw.githubusercontent.com/**", (route) => route.abort());

  await page.goto("/");
  await expect(page).toHaveURL(/\/setup(?:\?|$)/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Welcome to Kiro Proxy");
  await expect(page.getByText("12345678", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("12345678");

  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/?$/);
  await expect(page.locator("main#main h1")).toHaveText("Overview");
  await expect(page.locator('[data-slot="change-password-notice"]')).toHaveText(
    "Change the generated password in Settings.",
  );

  await page.reload();
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/?$/);
  await expect(page.locator("main#main h1")).toHaveText("Overview");
});

test("sign-out drops the change-password hint", async ({ page }) => {
  await firstSignIn(page);
  const hint = page.locator('[data-slot="change-password-notice"]');
  await expect(hint).toHaveText("Change the generated password in Settings.");
  await page.getByRole("button", { name: "Admin menu" }).first().click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/(login|setup)/);
  await expect(hint).toBeHidden();
});
