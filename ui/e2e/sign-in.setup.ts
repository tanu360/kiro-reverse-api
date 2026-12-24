import { test as setup } from "@playwright/test";
import { firstSignIn, SIGNED_IN_STATE } from "../src/test/e2e";

setup("sign in once for every other test", async ({ page }) => {
  await firstSignIn(page);
  await page.context().storageState({ path: SIGNED_IN_STATE });
});
