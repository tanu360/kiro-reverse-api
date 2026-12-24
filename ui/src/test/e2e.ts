/// <reference types="node" />
import { expect, type Page } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 6391);
export const E2E_ORIGIN = `http://127.0.0.1:${String(PORT)}`;

export const SIGNED_IN_STATE = "node_modules/.cache/e2e-signed-in.json";

export const FIRST_RUN_STATE = {
  cookies: [],
  origins: [
    {
      origin: E2E_ORIGIN,
      localStorage: [
        { name: "kiro_mock_password", value: "12345678" },
        { name: "kiro_mock_scenario", value: "small" },
      ],
    },
  ],
};

export async function openApp(page: Page, path = "/"): Promise<void> {
  await page.route("https://raw.githubusercontent.com/**", (route) => route.abort());
  await page.goto(path);
  await expect(page.locator("main#main")).toBeVisible();
}

export async function firstSignIn(page: Page): Promise<void> {
  await page.goto("/");
  await page.waitForURL(/\/setup/);
  await expect(page.locator('input[type="password"]')).toHaveValue("12345678");
  await page.locator('button[type="submit"]').click();
  await expect(page.locator("main#main h1")).toHaveText("Overview");
}
