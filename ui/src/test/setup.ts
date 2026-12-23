import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, vi } from "vitest";
import { resetMockDb } from "@/lib/mocks/db";
import { mockServer } from "@/lib/mocks/node";
import { queryClient } from "@/lib/query-client";
import { settleRouters } from "./routers";

configure({ asyncUtilTimeout: 3000 });

vi.stubGlobal("EventSource", undefined);

if (!window.matchMedia) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string): MediaQueryList => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

if (!("ResizeObserver" in globalThis)) {
  class ResizeObserverStub implements ResizeObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  globalThis.ResizeObserver = ResizeObserverStub;
}

if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

if (!Element.prototype.hasPointerCapture) {
  Element.prototype.hasPointerCapture = () => false;
}

if (!Element.prototype.releasePointerCapture) {
  Element.prototype.releasePointerCapture = () => {};
}

if (!Element.prototype.getAnimations) {
  Element.prototype.getAnimations = () => [];
}

if (!URL.createObjectURL) {
  URL.createObjectURL = () => "blob:mock";
}

if (!URL.revokeObjectURL) {
  URL.revokeObjectURL = () => {};
}

beforeAll(() => {
  mockServer.listen({ onUnhandledFrame: "error" });
});

afterEach(async () => {
  await settleRouters();
  cleanup();
  mockServer.resetHandlers();
  resetMockDb();
  localStorage.clear();
  sessionStorage.clear();
  queryClient.clear();
});

afterAll(() => {
  mockServer.close();
});
