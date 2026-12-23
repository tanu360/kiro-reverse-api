// Must match the header serveMockWorker sets in vite.config.ts.
export const UNHANDLED_HEADER = "X-Kiro-Mock-Unhandled";

const ACTIVATE_TIMEOUT_MS = 3_000;

// Chrome stops idle service workers; the restarted one forgets which pages are mocked.
export function installWorkerRecovery(target: { fetch: typeof fetch } = window): void {
  const nativeFetch = target.fetch.bind(target);
  let activating: Promise<boolean> | null = null;

  target.fetch = async (input, init) => {
    // A Request body can be read once, so keep a copy for the repeat.
    const repeat = input instanceof Request ? input.clone() : input;
    const response = await nativeFetch(input, init);
    if (response.status !== 503 || !response.headers.has(UNHANDLED_HEADER)) return response;
    activating ??= activateMocking().finally(() => {
      activating = null;
    });
    return (await activating) ? nativeFetch(repeat, init) : response;
  };
}

function activateMocking(): Promise<boolean> {
  if (!("serviceWorker" in navigator)) return Promise.resolve(false);
  const container = navigator.serviceWorker;
  const { controller } = container;
  if (!controller) return Promise.resolve(false);
  return new Promise((resolve) => {
    const finish = (enabled: boolean) => {
      clearTimeout(timer);
      container.removeEventListener("message", onMessage);
      resolve(enabled);
    };
    const onMessage = (event: MessageEvent) => {
      if ((event.data as { type?: unknown } | null)?.type === "MOCKING_ENABLED") finish(true);
    };
    const timer = setTimeout(() => {
      finish(false);
    }, ACTIVATE_TIMEOUT_MS);
    container.addEventListener("message", onMessage);
    controller.postMessage("MOCK_ACTIVATE");
  });
}
