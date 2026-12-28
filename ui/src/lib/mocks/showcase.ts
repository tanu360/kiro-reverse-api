import { seedProxyPoolMock } from "@/features/proxy-pool/mocks";
import { mockDb, mockNowUnix } from "./db";

const RELEASE_NOTES =
  "📱 On a phone, the menu button at the top left shows an orange dot when a new version is out, so you see the update without opening the menu.";

const RELEASE_TRANSLATIONS = {
  zh: "📱 在手机上，有新版本时左上角的菜单按钮会显示橙色圆点，不打开菜单也能看到更新。",
  ja: "📱 スマートフォンでは、新しいバージョンが出ると左上のメニューボタンにオレンジの点が付き、メニューを開かなくても気づけます。",
  vi: "📱 Trên điện thoại, nút menu ở góc trên bên trái hiện chấm cam khi có phiên bản mới, nên bạn thấy bản cập nhật mà không cần mở menu.",
  "pt-BR":
    "📱 No celular, o botão de menu no canto superior esquerdo mostra um ponto laranja quando há uma nova versão, e você vê a atualização sem abrir o menu.",
};

const DAY = 86_400;

export function applyShowcase(): void {
  const now = mockNowUnix();

  mockDb.version = "4.0.9";
  mockDb.remoteVersion = {
    version: "4.1.0",
    changelog: RELEASE_NOTES,
    translations: RELEASE_TRANSLATIONS,
  };

  mockDb.responseHeaders = [
    { name: "X-Request-Id", value: "{request_id}", enabled: true },
    { name: "X-Kiro-Account", value: "{account_id}", enabled: true },
    { name: "X-Served-By", value: "kiro-proxy {model}", enabled: false },
  ];

  const original = mockDb.accounts.find(
    (account) => account.authMethod.toLowerCase() === "idc" && account.email.trim() !== "",
  );
  if (original) {
    const id = `dup-${original.id.slice(4)}`;
    const copy = {
      ...original,
      id,
      nickname: original.nickname ? `${original.nickname} (old)` : "",
      lastRefresh: original.lastRefresh - 21 * DAY,
      expiresAt: original.expiresAt - 21 * DAY,
      enabled: false,
    };
    mockDb.accounts.push(copy);
    if (original.id in mockDb.secrets) {
      mockDb.secrets[id] = { ...mockDb.secrets[original.id], ...copy };
    }
  }

  const ids = mockDb.accounts.filter((account) => account.enabled).map((account) => account.id);
  const assignments: Record<string, string> = {};
  ids.slice(0, 9).forEach((accountId, index) => {
    assignments[accountId] = index % 3 === 2 ? "p2" : "p1";
  });
  seedProxyPoolMock({
    mode: "on",
    directFallback: true,
    checkIntervalMin: 10,
    proxies: [
      {
        id: "p1",
        label: "Frankfurt residential",
        url: "socks5h://de1.proxy.northwind.studio:1080",
        username: "kiro",
        password: "showcase-secret",
        createdAt: (now - 12 * DAY) * 1000,
        health: { status: "ok", checkedAt: (now - 4 * 60) * 1000, latencyMs: 182 },
      },
      {
        id: "p2",
        label: "Virginia DC",
        url: "http://us-east.proxy.northwind.studio:3128",
        username: "",
        password: "",
        createdAt: (now - 9 * DAY) * 1000,
        health: { status: "ok", checkedAt: (now - 4 * 60) * 1000, latencyMs: 64 },
      },
      {
        id: "p3",
        label: "Singapore backup",
        url: "https://sg.proxy.northwind.studio:8443",
        username: "kiro",
        password: "showcase-secret",
        createdAt: (now - 3 * DAY) * 1000,
        health: {
          status: "failed",
          checkedAt: (now - 4 * 60) * 1000,
          failedAt: (now - 4 * 60) * 1000,
          lastError: "proxyconnect tcp: dial tcp: i/o timeout",
          errorCode: "timeout",
        },
      },
      {
        id: "p4",
        label: "",
        url: "socks5://10.0.0.24:1080",
        username: "",
        password: "",
        createdAt: (now - 20 * 60) * 1000,
        health: { status: "unknown" },
      },
    ],
    assignments,
  });
}
