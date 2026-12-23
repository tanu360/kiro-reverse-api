import { expect, test } from "@playwright/test";

test("serves the admin app shell", async ({ page }) => {
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);
  await expect(page.locator("#root")).toBeAttached();
});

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
