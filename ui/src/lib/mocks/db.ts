import type { AccountHealth } from "@/lib/api/account-health";
import type { LogRetention } from "@/lib/api/log-retention";
import type { ResponseHeaderRule } from "@/lib/api/response-headers";
import type { TunnelStatus } from "@/lib/api/tunnel";
import type {
  Account,
  AccountFull,
  ApiKey,
  BackupEntry,
  BackupSchedule,
  EndpointConfig,
  ModelMappingRule,
  ModelMixEntry,
  ObserveError,
  PromptFilterConfig,
  ProxyConfig,
  RequestRecord,
  Settings,
  ThinkingConfig,
  UpstreamConfig,
} from "@/lib/api/types";
import {
  annotateConversations,
  buildModelMix,
  defaultEndpoint,
  defaultPromptFilter,
  defaultSettings,
  defaultThinking,
  defaultUpstream,
  makeAccountFull,
  seedAccounts,
  seedApiKeys,
  seedBackups,
  seedErrors,
  seedModelMappings,
  seedRequests,
} from "./fixtures";
import { seedFullDataset } from "./fixtures-full";
import { freshMockUpdate, type MockServerKind, type MockUpdate } from "./update";

export type MockScenario = "full" | "small" | "empty";
export const MOCK_SCENARIOS: readonly MockScenario[] = ["full", "small", "empty"];

export interface MockDb {
  adminPassword: string;
  firstRunPending: boolean;
  failedLogins: number;
  twoFactor: MockTwoFactor;
  metrics: { enabled: boolean; token: string };
  tunnel: MockTunnel;
  accounts: Account[];
  secrets: Record<string, AccountFull>;
  apiKeys: (ApiKey & { key: string })[];
  requests: RequestRecord[];
  errors: ObserveError[];
  modelMix: ModelMixEntry[];
  backups: BackupEntry[];
  schedule: BackupSchedule;
  settings: Settings;
  thinking: ThinkingConfig;
  modelMappings: ModelMappingRule[];
  endpoint: EndpointConfig;
  upstream: Omit<UpstreamConfig, "apiRegions">;
  proxy: ProxyConfig;
  promptFilter: PromptFilterConfig;
  logRetention: LogRetention;
  responseHeaders: ResponseHeaderRule[];
  accountHealth: AccountHealth;
  startedAt: number;
  version: string;
  remoteVersion: { version: string; changelog: string };
  server: MockServerKind;
  update: MockUpdate;
  pending: {
    iam: Record<string, unknown>;
    microsoft: Record<string, unknown>;
    builderId: Record<string, { polls: number }>;
  };
}

interface MockTwoFactor {
  enabled: boolean;
  enabledAt: number;
  secret: string;
  recovery: string[];
  lastStep: number;
  pendingUntil: number;
  challenges: Record<string, { expiresAt: number; failures: number }>;
  resetByEnv: boolean;
}

interface MockTunnel {
  enabled: boolean;
  hostname: string;
  signedIn: boolean;
  since: number;
  pinned: Partial<TunnelStatus> | null;
}

function freshTunnel(): MockTunnel {
  return { enabled: false, hostname: "kiro-proxy", signedIn: false, since: 0, pinned: null };
}

function freshTwoFactor(): MockTwoFactor {
  return {
    enabled: false,
    enabledAt: 0,
    secret: "",
    recovery: [],
    lastStep: 0,
    pendingUntil: 0,
    challenges: {},
    resetByEnv: false,
  };
}

export function mockNowUnix(): number {
  return Math.floor(Date.now() / 1000);
}

const SEED_REQUEST_COUNT = 320;

const MOCK_PASSWORD_KEY = "kiro_mock_password";
const MOCK_FIRST_RUN_KEY = "kiro_mock_first_run_done";

function mockFirstRunPending(): boolean {
  if (import.meta.env.VITE_MOCK !== "1") return true;
  try {
    return localStorage.getItem(MOCK_FIRST_RUN_KEY) !== "1";
  } catch {
    return true;
  }
}

export function claimMockPassword(password = mockDb.adminPassword): void {
  mockDb.adminPassword = password;
  mockDb.firstRunPending = false;
  if (import.meta.env.VITE_MOCK !== "1") return;
  try {
    localStorage.setItem(MOCK_PASSWORD_KEY, password);
    localStorage.setItem(MOCK_FIRST_RUN_KEY, "1");
  } catch {}
}

function mockAdminPassword(): string {
  if (import.meta.env.MODE === "test") return "12345678";
  const pinned = import.meta.env.VITE_MOCK_PASSWORD;
  if (pinned) return pinned;
  try {
    const stored = localStorage.getItem(MOCK_PASSWORD_KEY);
    if (stored) return stored;
  } catch {}
  const [random] = crypto.getRandomValues(new Uint32Array(1));
  const password = String(random % 100_000_000).padStart(8, "0");
  try {
    localStorage.setItem(MOCK_PASSWORD_KEY, password);
  } catch {}
  return password;
}

const REMOTE_CHANGELOG = [
  "🧭 Requests can be filtered by API key, endpoint and error type, and the filters stay in the URL.",
  "📈 The Overview heatmap groups quiet accounts so a pool of 100+ accounts stays readable.",
  "🔁 Failover now skips accounts whose overage cap is reached instead of retrying them first.",
  "🌍 New: per-account proxy URLs accept socks5h:// with credentials.",
  "🛠️ Fixed: a restore from a backup without credentials no longer clears refresh tokens.",
].join("\n");

function baseDb(): Pick<
  MockDb,
  | "adminPassword"
  | "firstRunPending"
  | "failedLogins"
  | "twoFactor"
  | "metrics"
  | "tunnel"
  | "version"
  | "remoteVersion"
  | "server"
  | "update"
  | "pending"
  | "accountHealth"
> &
  Pick<MockDb, "responseHeaders"> {
  return {
    adminPassword: mockAdminPassword(),
    firstRunPending: mockFirstRunPending(),
    failedLogins: 0,
    twoFactor: freshTwoFactor(),
    metrics: { enabled: false, token: "" },
    tunnel: freshTunnel(),
    version: "2.1.0",
    remoteVersion: { version: "2.1.0", changelog: "" },
    server: "docker",
    update: freshMockUpdate(),
    pending: { iam: {}, microsoft: {}, builderId: {} },
    responseHeaders: [],
    accountHealth: {
      enabled: true,
      minIntervalSec: 300,
      maxRounds: 5,
      state: { lastHealAt: 0, rounds: 0, halted: false, haltedAt: 0, lastHealed: 0 },
    },
  };
}

function seedLogRetention(now: number, ran: boolean): LogRetention {
  return {
    days: 90,
    defaultDays: 90,
    maxDays: 365,
    lastRunAt: ran ? now - 3 * 3600 : 0,
    lastPrunedRequests: ran ? 412 : 0,
    lastPrunedErrors: ran ? 37 : 0,
    archivedRequests: ran ? 18_240 : 0,
    oldestRequestTs: 0,
  };
}

function seedFullDb(now: number): MockDb {
  const data = seedFullDataset(now);
  annotateConversations(data.requests, now);
  return {
    ...baseDb(),
    ...data,
    upstream: defaultUpstream(),
    modelMix: buildModelMix(data.requests, data.errors),
    logRetention: seedLogRetention(now, true),
    metrics: { enabled: true, token: "kpm_6f1d0c9a2b7e4f5a8c3d1e0b9a7f6e5d4c3b2a1f0e9d8c7b" },
    remoteVersion: { version: "2.2.0", changelog: REMOTE_CHANGELOG },
  };
}

function seedEmptyDb(now: number): MockDb {
  return {
    ...baseDb(),
    accounts: [],
    secrets: {},
    apiKeys: [],
    requests: [],
    errors: [],
    modelMix: [],
    backups: [],
    schedule: {},
    settings: defaultSettings(),
    thinking: defaultThinking(),
    modelMappings: [],
    endpoint: defaultEndpoint(),
    upstream: defaultUpstream(),
    proxy: { proxyURL: "" },
    promptFilter: defaultPromptFilter(),
    logRetention: seedLogRetention(now, false),
    startedAt: now - 42,
  };
}

function seedDb(scenario: MockScenario): MockDb {
  const now = mockNowUnix();
  if (scenario === "full") return seedFullDb(now);
  if (scenario === "empty") return seedEmptyDb(now);
  const accounts = seedAccounts();
  const requests = seedRequests(now, SEED_REQUEST_COUNT);
  annotateConversations(requests, now);
  const errors = seedErrors(requests);
  return {
    ...baseDb(),
    accounts,
    secrets: Object.fromEntries(accounts.map((account) => [account.id, makeAccountFull(account)])),
    apiKeys: seedApiKeys(),
    requests,
    errors,
    modelMix: buildModelMix(requests, errors),
    backups: seedBackups(now),
    schedule: { enabled: true, cadence: "daily", keep: 14, lastRun: now - 6 * 3600 },
    settings: defaultSettings(),
    thinking: defaultThinking(),
    modelMappings: seedModelMappings(),
    endpoint: defaultEndpoint(),
    upstream: defaultUpstream(),
    proxy: { proxyURL: "socks5://user:p%40ss@127.0.0.1:1080" },
    promptFilter: {
      ...defaultPromptFilter(),
      rules: [
        {
          id: "rule-1761900000000",
          name: "Hide internal hostnames",
          type: "regex",
          match: "\\b[a-z0-9-]+\\.corp\\.northwind-labs\\.com\\b",
          replace: "internal-host",
          enabled: true,
        },
        {
          id: "rule-1761900060000",
          name: "Drop telemetry lines",
          type: "lines-containing",
          match: "telemetry-session-id",
          enabled: true,
        },
      ],
    },
    logRetention: seedLogRetention(now, true),
    startedAt: now - 26 * 3600,
  };
}

let scenario: MockScenario = "small";

export const mockDb: MockDb = seedDb(scenario);

export function mockScenario(): MockScenario {
  return scenario;
}

export function resetMockDb(next: MockScenario = scenario): void {
  scenario = next;
  Object.assign(mockDb, seedDb(next));
}
