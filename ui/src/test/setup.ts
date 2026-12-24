import { noop } from "@/lib/utils";
import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, vi } from "vitest";
import { setActiveLang } from "@/lib/i18n";
import { resetMockDb } from "@/lib/mocks/db";
import { mockServer } from "@/lib/mocks/node";
import { queryClient } from "@/lib/query-client";
import { mediaQueryList } from "./match-media";
import { settleRouters } from "./routers";

configure({ asyncUtilTimeout: 3000 });

vi.stubGlobal("EventSource", undefined);

Object.defineProperty(window, "matchMedia", {
  configurable: true,
  writable: true,
  value: (query: string) => mediaQueryList(query, false),
});

class ResizeObserverStub implements ResizeObserver {
  observe = noop;
  unobserve = noop;
  disconnect = noop;
}
globalThis.ResizeObserver = ResizeObserverStub;

Element.prototype.scrollIntoView = noop;

Element.prototype.hasPointerCapture = () => false;

Element.prototype.releasePointerCapture = noop;

Element.prototype.getAnimations = () => [];

// Skullet skips its @scope stylesheet when it finds one; jsdom would rescan the page for it on every
// style read.
document.documentElement.style.setProperty("--skullet", "1");
const skulletStyle = document.createElement("style");
skulletStyle.dataset.href = "skullet";
document.head.append(skulletStyle);

URL.createObjectURL = () => "blob:mock";

URL.revokeObjectURL = noop;

beforeAll(() => {
  mockServer.listen({ onUnhandledFrame: "error" });
});

afterEach(async () => {
  await settleRouters();
  cleanup();
  mockServer.resetHandlers();
  resetMockDb();
  setActiveLang(null);
  localStorage.clear();
  sessionStorage.clear();
  queryClient.clear();
});

afterAll(() => {
  mockServer.close();
});
