import { readStorage, writeStorage } from "@/lib/storage";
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

export function resolveMockScenario(): MockScenario {
  const fromUrl = asScenario(new URLSearchParams(window.location.search).get(PARAM));
  if (fromUrl) {
    writeStorage(KEY, fromUrl, "session");
    return fromUrl;
  }
  return asScenario(readStorage(KEY, "session")) ?? asScenario(readStorage(KEY)) ?? DEFAULT;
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
    writeStorage(SERVER_KEY, fromUrl, "session");
    return fromUrl;
  }
  return asServerKind(readStorage(SERVER_KEY, "session")) ?? "binary";
}
