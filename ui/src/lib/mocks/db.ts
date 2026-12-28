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
  RemoteVersionJson,
  RequestRecord,
  Settings,
  ThinkingConfig,
  UpstreamConfig,
} from "@/lib/api/types";
import { readStorage, writeStorage } from "@/lib/storage";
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
  remoteVersion: RemoteVersionJson;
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
  challenges: Map<string, { expiresAt: number; failures: number }>;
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
    challenges: new Map(),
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
  return readStorage(MOCK_FIRST_RUN_KEY) !== "1";
}

export function claimMockPassword(password = mockDb.adminPassword): void {
  mockDb.adminPassword = password;
  mockDb.firstRunPending = false;
  if (import.meta.env.VITE_MOCK !== "1") return;
  writeStorage(MOCK_PASSWORD_KEY, password);
  writeStorage(MOCK_FIRST_RUN_KEY, "1");
}

function mockAdminPassword(): string {
  if (import.meta.env.MODE === "test") return "12345678";
  const pinned = import.meta.env.VITE_MOCK_PASSWORD;
  if (pinned) return pinned;
  const stored = readStorage(MOCK_PASSWORD_KEY);
  if (stored) return stored;
  const [random] = crypto.getRandomValues(new Uint32Array(1));
  const password = String(random % 100_000_000).padStart(8, "0");
  writeStorage(MOCK_PASSWORD_KEY, password);
  return password;
}

const REMOTE_CHANGELOG = [
  "🧭 Requests can be filtered by API key, endpoint and error type, and the filters stay in the URL.",
  "📈 The Overview heatmap groups quiet accounts so a pool of 100+ accounts stays readable.",
  "🔁 Failover now skips accounts whose overage cap is reached instead of retrying them first.",
  "🌍 New: per-account proxy URLs accept socks5h:// with credentials.",
  "🛠️ Fixed: a restore from a backup without credentials no longer clears refresh tokens.",
].join("\n");

const REMOTE_TRANSLATIONS = {
  zh: [
    "🧭 请求可按 API Key、接口和错误类型筛选，筛选条件保留在 URL 中。",
    "📈 概览热力图会合并不活跃的账号，100 个以上账号的账号池也清晰易读。",
    "🔁 故障转移会跳过已达超额上限的账号，不再先重试它们。",
    "🌍 各账号的代理 URL 支持带凭据的 socks5h://。",
    "🛠️ 恢复不含凭据的备份时，不再清除刷新令牌。",
  ].join("\n"),
  ja: [
    "🧭 リクエストを API キー、エンドポイント、エラーの種類で絞り込めます。条件は URL に残ります。",
    "📈 概要のヒートマップは動きの少ないアカウントをまとめ、100 件を超えるプールでも読みやすくなりました。",
    "🔁 フェイルオーバーは超過上限に達したアカウントを先に再試行せず、スキップします。",
    "🌍 アカウントごとのプロキシ URL で、認証情報付きの socks5h:// を使えます。",
    "🛠️ 認証情報を含まないバックアップを復元しても、リフレッシュトークンは消えません。",
  ].join("\n"),
  vi: [
    "🧭 Có thể lọc yêu cầu theo API key, endpoint và loại lỗi; bộ lọc được giữ trong URL.",
    "📈 Heatmap ở trang Tổng quan gộp các tài khoản ít hoạt động để pool hơn 100 tài khoản vẫn dễ đọc.",
    "🔁 Failover bỏ qua tài khoản đã chạm trần vượt mức thay vì thử lại chúng trước.",
    "🌍 URL proxy riêng của từng tài khoản nhận socks5h:// kèm thông tin đăng nhập.",
    "🛠️ Khôi phục bản sao lưu không có thông tin đăng nhập không còn xóa refresh token.",
  ].join("\n"),
  "pt-BR": [
    "🧭 As requisições podem ser filtradas por chave de API, endpoint e tipo de erro, e os filtros ficam na URL.",
    "📈 O mapa de calor da Visão geral agrupa contas pouco usadas para que um pool com mais de 100 contas continue legível.",
    "🔁 O failover agora pula contas que atingiram o limite de excedente em vez de tentá-las primeiro.",
    "🌍 As URLs de proxy por conta aceitam socks5h:// com credenciais.",
    "🛠️ Restaurar um backup sem credenciais não apaga mais os refresh tokens.",
  ].join("\n"),
};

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
    remoteVersion: {
      version: "2.2.0",
      changelog: REMOTE_CHANGELOG,
      translations: REMOTE_TRANSLATIONS,
    },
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
