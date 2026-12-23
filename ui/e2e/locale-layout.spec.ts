/// <reference lib="dom" />
import { expect, type Page, test } from "@playwright/test";

const PASSWORD = "12345678";

async function signIn(page: Page): Promise<void> {
  await page.goto("/");
  await page.waitForURL(/\/(setup|login)/);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL(/^https?:\/\/[^/]+\/?$/);
  await expect(page.locator("main#main")).toBeVisible();
}

for (const lang of ["vi", "pt-BR", "ja"]) {
  test.describe(`${lang} layout`, () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.addInitScript((stored) => {
        if (location.protocol.startsWith("http")) localStorage.setItem("kiro_lang", stored);
      }, lang);
      await page.route("https://raw.githubusercontent.com/**", (route) => route.abort());
    });

    test("the boot script sets <html lang> before the app loads", async ({ page }) => {
      await page.route("**/src/main.tsx", (route) => route.abort());
      await page.goto("/");
      await expect(page.locator("html")).toHaveAttribute("lang", lang);
    });

    test("the accounts table fits 1440 px without sideways scroll", async ({ page }) => {
      await signIn(page);
      await page.goto("/accounts");
      const container = page.locator('[data-slot="table-container"]');
      await expect(container.locator("tbody tr:not([aria-hidden])").first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const { scrollWidth, clientWidth } = await container.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      }));
      expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
    });
  });
}
