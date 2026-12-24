import { expect, test } from "@playwright/test";
import { signIn } from "../src/test/e2e-sign-in";

test("hiding the tallest series rescales the traffic chart to the rest", async ({ page }) => {
  await signIn(page);
  await page.goto("/?range=24h");
  const traffic = page.getByRole("region", { name: "Traffic", exact: true });
  const succeeded = traffic.getByRole("button", { name: /^Succeeded/ });
  await expect(succeeded).toHaveAttribute("aria-pressed", "true");
  const top = async (): Promise<number> => {
    const labels = await traffic.locator("[data-slot=chart-y-axis] *").allTextContents();
    return Math.max(
      0,
      ...labels.map((text) => Number(text.replace(/,/g, ""))).filter(Number.isFinite),
    );
  };
  await expect.poll(top).toBeGreaterThan(0);
  const before = await top();

  await succeeded.click();
  await expect(succeeded).toHaveAttribute("aria-pressed", "false");
  await expect
    .poll(async () => {
      const now = await top();
      return now > 0 && now < before;
    })
    .toBe(true);

  await succeeded.click();
  await expect.poll(top).toBe(before);
});
