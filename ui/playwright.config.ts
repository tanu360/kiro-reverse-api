import { defineConfig, devices } from "@playwright/test";

// Never reuse a running server: it could serve another checkout's code.
const PORT = Number(process.env.E2E_PORT ?? 6391);
const origin = `http://127.0.0.1:${String(PORT)}`;
const CI = Boolean(process.env.CI);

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
    baseURL: `${origin}/`,
    storageState: {
      cookies: [],
      origins: [
        {
          origin,
          localStorage: [
            { name: "kiro_mock_password", value: "12345678" },
            { name: "kiro_mock_scenario", value: "small" },
          ],
        },
      ],
    },
    trace: "retain-on-failure",
    // Headless Chrome 156/157 can SIGSEGV when overlays close during Overview animations.
    reducedMotion: "reduce",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `vite build --mode mock --logLevel warn && vite preview --mode mock --host 127.0.0.1 --port ${String(PORT)} --strictPort`,
    url: `${origin}/`,
    reuseExistingServer: false,
    // Empty overrides a VITE_MOCK_PASSWORD pinned in .env.mock.local.
    env: { VITE_MOCK_PASSWORD: "" },
  },
});
