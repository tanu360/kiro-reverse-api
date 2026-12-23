import { MOCK_SCENARIOS, type MockScenario } from "./db";
import { MOCK_SERVER_KINDS, type MockServerKind } from "./update";

const PARAM = "mock";
const KEY = "kiro_mock_scenario";
const DEFAULT: MockScenario = "full";

function asScenario(value: string | null | undefined): MockScenario | null {
  const normalized = (value ?? "").trim().toLowerCase();
  return (MOCK_SCENARIOS as readonly string[]).includes(normalized)
    ? (normalized as MockScenario)
    : null;
}

function read(storage: () => Storage, key: string): string | null {
  try {
    return storage().getItem(key);
  } catch {
    return null;
  }
}

export function resolveMockScenario(): MockScenario {
  const fromUrl = asScenario(new URLSearchParams(window.location.search).get(PARAM));
  if (fromUrl) {
    try {
      sessionStorage.setItem(KEY, fromUrl);
    } catch {}
    return fromUrl;
  }
  return (
    asScenario(read(() => sessionStorage, KEY)) ??
    asScenario(read(() => localStorage, KEY)) ??
    DEFAULT
  );
}

const SERVER_PARAM = "server";
const SERVER_KEY = "kiro_mock_server";

function asServerKind(value: string | null | undefined): MockServerKind | null {
  const normalized = (value ?? "").trim().toLowerCase();
  return (MOCK_SERVER_KINDS as readonly string[]).includes(normalized)
    ? (normalized as MockServerKind)
    : null;
}

export function resolveMockServer(): MockServerKind {
  const fromUrl = asServerKind(new URLSearchParams(window.location.search).get(SERVER_PARAM));
  if (fromUrl) {
    try {
      sessionStorage.setItem(SERVER_KEY, fromUrl);
    } catch {}
    return fromUrl;
  }
  return asServerKind(read(() => sessionStorage, SERVER_KEY)) ?? "binary";
}
