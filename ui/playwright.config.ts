import { defineConfig, devices } from "@playwright/test";
import { E2E_ORIGIN, FIRST_RUN_STATE, SIGNED_IN_STATE } from "./src/test/e2e";

const CI = Boolean(process.env.CI);
const chrome = devices["Desktop Chrome"];

export default defineConfig({
  testDir: "e2e",
  outputDir: "test-results",
  fullyParallel: true,
  forbidOnly: CI,
  reporter: CI ? [["github"], ["list"]] : "list",
  // Four per runner: the pages come prebuilt, so the browsers have its cores to themselves.
  workers: CI ? 4 : undefined,
  expect: { timeout: 15_000 },
  use: {
    baseURL: `${E2E_ORIGIN}/`,
    trace: "retain-on-failure",
    // Headless Chrome 156/157 can SIGSEGV when overlays close during Overview animations.
    reducedMotion: "reduce",
  },
  projects: [
    {
      name: "sign-in",
      testMatch: "**/*.setup.ts",
      use: { ...chrome, storageState: FIRST_RUN_STATE },
    },
    {
      name: "chromium",
      dependencies: ["sign-in"],
      use: { ...chrome, storageState: SIGNED_IN_STATE },
    },
  ],
  webServer: {
    command: `vite build --mode mock --logLevel warn && vite preview --mode mock --host 127.0.0.1 --port ${new URL(E2E_ORIGIN).port} --strictPort`,
    url: `${E2E_ORIGIN}/`,
    // Never reuse a running server: it could serve another checkout's code.
    reuseExistingServer: false,
    // Empty overrides a VITE_MOCK_PASSWORD pinned in .env.mock.local.
    env: { VITE_MOCK_PASSWORD: "" },
  },
});
