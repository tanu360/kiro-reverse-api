import { setupWorker } from "msw/browser";
import { mockDb, resetMockDb } from "./db";
import { allHandlers } from "./handlers";
import { resolveMockScenario, resolveMockServer } from "./scenario";
import { applyShowcase } from "./showcase";
import { applyUpdatedVersion } from "./update";
import { installWorkerRecovery } from "./worker-recovery";

export async function startMockWorker(): Promise<void> {
  const scenario = resolveMockScenario();
  const started = performance.now();
  resetMockDb(scenario);
  if (scenario === "full") applyShowcase();
  mockDb.server = resolveMockServer();
  applyUpdatedVersion();
  const ms = Math.round(performance.now() - started);
  console.info(
    `[mock] ${scenario} dataset in ${String(ms)} ms: ${String(mockDb.accounts.length)} accounts, ` +
      `${String(mockDb.requests.length)} requests, ${String(mockDb.apiKeys.length)} API keys, ` +
      `${String(mockDb.backups.length)} backups. Switch with ?mock=full|small|empty; server ${mockDb.server} (?server=binary|docker|windows|readonly|fail).`,
  );
  const worker = setupWorker(...allHandlers);
  if (!("serviceWorker" in navigator)) {
    const { FetchEventSource } = await import("./fetch-event-source");
    Object.defineProperty(window, "EventSource", {
      configurable: true,
      value: FetchEventSource,
      writable: true,
    });
  }
  await worker.start({
    serviceWorker: { url: "/mockServiceWorker.js", options: { scope: "/" } },
    onUnhandledFrame: "bypass",
    quiet: true,
  });
  installWorkerRecovery();
  reloadIfUncontrolled();
}

const RELOAD_KEY = "kiro_mock_worker_reload";

// A hard reload bypasses the service worker; reload once, and the session flag stops loops.
function reloadIfUncontrolled(): void {
  if (!("serviceWorker" in navigator)) return;
  if (navigator.serviceWorker.controller) {
    sessionStorage.removeItem(RELOAD_KEY);
    return;
  }
  const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
  if (Date.now() - last < 10_000) {
    console.error(
      "[mock] The mock service worker does not control this page. Turn off DevTools > Application > Service workers > Bypass for network, then reload.",
    );
    return;
  }
  sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  location.reload();
}
