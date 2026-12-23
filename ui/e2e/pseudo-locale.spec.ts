/// <reference lib="dom" />
import { expect, type Page, test } from "@playwright/test";

const PASSWORD = "12345678";
const OPEN = "⟦";
const CLOSE = "⟧";

const ALLOWED_WORDS = new Set(
  [
    "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec",
    "Mon Tue Wed Thu Fri Sat Sun AM PM",
    "ago in yesterday today tomorrow now last next this",
    "second seconds minute minutes hour hours day days week weeks month months year years",
    "sec min hr ms s m h d B KB MB GB TB K M T byte bytes",
    "Kiro Proxy AWS Builder ID IAM Identity Center Microsoft Entra Claude Code Codex OpenAI",
    "Anthropic JSON URL HTTP GET POST PUT PATCH DELETE Ctrl Shift Alt Enter Esc Tab",
    "English 中文 日本語 Tiếng Việt Português Brasil",
  ]
    .join(" ")
    .split(/\s+/),
);

const DATA_PATTERNS: RegExp[] = [
  /^[\w.*+-]+@[\w.*-]+$/,
  /^[A-Za-z][\w]*(?:[-_.:][\w*]+)+…?$/,
  /^(?:sk|ksk)[-_][\w*]+$/,
  /^(?:https?:\/\/|\/)\S*$/,
  /^v\d+(?:\.\d+)*$/,
  /^[\da-f]+(?:-[\da-f]+)*…?$/i,
  /^[\d.,]+(?:K|M|B|T|KB|MB|GB|ms|s|m|h|d)$/,
  /^\p{L}$/u,
];

const WORD_SEPARATORS = /[\s,;·|()[\]{}"'“”«»:]+/;

interface Leak {
  where: string;
  text: string;
}

function collectLeaks(markers: { open: string; close: string }): Leak[] {
  const { open, close } = markers;
  const leaks: Leak[] = [];
  const visible = (el: Element | null): boolean =>
    Boolean(el?.checkVisibility({ visibilityProperty: true }));
  const describeElement = (el: Element) => {
    const slot = el.getAttribute("data-slot");
    return `<${el.tagName.toLowerCase()}${slot ? ` data-slot=${slot}` : ""}>`;
  };

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let depth = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || ["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"].includes(parent.tagName)) continue;
    if (parent.closest("code, pre, kbd, samp, [data-slot=copy-field] [role=textbox]")) continue;
    if (parent.getAttribute("role") === "presentation" && parent.style.clipPath) continue;
    let outside = "";
    for (const ch of node.nodeValue ?? "") {
      if (ch === open) {
        depth += 1;
        outside += "\n";
      } else if (ch === close) {
        depth = Math.max(0, depth - 1);
        outside += "\n";
      } else if (depth === 0) outside += ch;
    }
    if (/\p{L}/u.test(outside) && visible(parent)) {
      leaks.push({ where: `text ${describeElement(parent)}`, text: outside });
    }
  }

  const attributes = [
    "aria-label",
    "aria-description",
    "aria-roledescription",
    "title",
    "placeholder",
    "alt",
    "aria-valuetext",
  ];
  for (const el of document.body.querySelectorAll(attributes.map((a) => `[${a}]`).join(","))) {
    if (!visible(el)) continue;
    for (const name of attributes) {
      const value = el.getAttribute(name);
      if (!value) continue;
      let level = 0;
      let outside = "";
      for (const ch of value) {
        if (ch === open) {
          level += 1;
          outside += "\n";
        } else if (ch === close) {
          level = Math.max(0, level - 1);
          outside += "\n";
        } else if (level === 0) outside += ch;
      }
      if (/\p{L}/u.test(outside))
        leaks.push({ where: `${name} ${describeElement(el)}`, text: outside });
    }
  }

  if (!document.title.startsWith(open))
    leaks.push({ where: "document.title", text: document.title });
  return leaks;
}

function collectServerStrings(page: Page): Set<string> {
  const strings = new Set<string>();
  const visit = (value: unknown) => {
    if (typeof value === "string") {
      if (value.trim()) strings.add(value.trim());
    } else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === "object") Object.values(value).forEach(visit);
  };
  page.on("response", async (response) => {
    if (!response.url().includes("/admin/api/")) return;
    if (!(response.headers()["content-type"] ?? "").includes("json")) return;
    visit(await response.json().catch(() => null));
  });
  return strings;
}

function isData(fragment: string, serverStrings: Set<string>): boolean {
  const text = fragment.trim();
  if (!/\p{L}/u.test(text) || serverStrings.has(text)) return true;
  const serverWords = new Set([...serverStrings].flatMap((value) => value.split(WORD_SEPARATORS)));
  const isDataToken = (token: string) => {
    const bare = token.replace(/^["'(]+|[)"',;.!?…]+$/g, "");
    return DATA_PATTERNS.some((pattern) => pattern.test(bare));
  };
  return text.split(/\s+/).every(
    (token) =>
      isDataToken(token) ||
      token
        .split(WORD_SEPARATORS)
        .filter((word) => /\p{L}/u.test(word))
        .every(
          (word) =>
            ALLOWED_WORDS.has(word.replace(/[.!?…]+$/, "")) ||
            isDataToken(word) ||
            serverWords.has(word),
        ),
  );
}

async function mockDbStrings(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const strings: string[] = [];
    const seen = new Set<unknown>();
    const visit = (value: unknown) => {
      if (typeof value === "string") strings.push(value.trim());
      else if (value && typeof value === "object" && !seen.has(value)) {
        seen.add(value);
        Object.values(value).forEach(visit);
      }
    };
    const path = "/src/lib/mocks/db.ts";
    const db = (await import(/* @vite-ignore */ path).catch(() => ({}))) as { mockDb?: unknown };
    visit(db.mockDb);
    return strings.filter(Boolean);
  });
}

async function expectAllTranslated(page: Page, serverStrings: Set<string>, label: string) {
  await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => undefined);
  await page.waitForTimeout(500);
  for (const value of await mockDbStrings(page)) serverStrings.add(value);
  const leaks = await page.evaluate(collectLeaks, { open: OPEN, close: CLOSE });
  const fragments = leaks.flatMap((leak) =>
    leak.text
      .split("\n")
      .map((part) => part.trim())
      .filter((part) => /\p{L}/u.test(part) && !isData(part, serverStrings))
      .map((part) => `${label}: ${leak.where} ${JSON.stringify(part)}`),
  );
  expect([...new Set(fragments)], `untranslated text on ${label}`).toEqual([]);
}

async function signIn(page: Page): Promise<void> {
  await page.goto("/");
  await page.waitForURL(/\/(setup|login)/);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL(/^https?:\/\/[^/]+\/?$/);
  await expect(page.getByRole("button", { name: /Search/ })).toBeVisible();
}

test.describe("pseudo locale", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test.setTimeout(120_000);

  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => {
      if (location.protocol.startsWith("http")) localStorage.setItem("kiro_lang", "pseudo");
    });
    await page.route("https://raw.githubusercontent.com/**", (route) => route.abort());
  });

  test("the setup page renders only translated text", async ({ page }) => {
    const serverStrings = collectServerStrings(page);
    await page.goto("/");
    await page.waitForURL(/\/setup/);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expectAllTranslated(page, serverStrings, "setup");
  });

  for (const route of ["", "accounts", "requests", "api", "settings", "backups", "no-such-page"]) {
    test(`/${route} renders only translated text`, async ({ page }) => {
      const serverStrings = collectServerStrings(page);
      await signIn(page);
      await page.goto(`/${route}`);
      await expect(page.locator("main#main")).toBeVisible();
      await expectAllTranslated(page, serverStrings, `/${route}`);
    });
  }

  test("the login page after sign-out renders only translated text", async ({ page }) => {
    const serverStrings = collectServerStrings(page);
    await signIn(page);
    await page.getByRole("button", { name: /Admin/ }).first().click();
    await page.getByRole("menuitem", { name: /Sign out/ }).click();
    await page.waitForURL(/\/login/);
    await expectAllTranslated(page, serverStrings, "login");
  });

  test("dialogs, menus and sheets render only translated text", async ({ page }) => {
    const serverStrings = collectServerStrings(page);
    await signIn(page);

    await page.keyboard.press("Control+k");
    await expect(page.getByRole("combobox", { name: /Search/ })).toBeVisible();
    await expectAllTranslated(page, serverStrings, "command menu");
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: /Language/ }).click();
    await expect(page.getByRole("menuitemradio").first()).toBeVisible();
    await expectAllTranslated(page, serverStrings, "language menu");
    await page.keyboard.press("Escape");

    await page.goto("/accounts");
    await page
      .getByRole("button", { name: /Add account/ })
      .first()
      .click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expectAllTranslated(page, serverStrings, "add-account dialog");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();

    const rowMenu = page
      .getByRole("main")
      .getByRole("button", { name: /More actions/ })
      .first();
    await rowMenu.click();
    await expect(page.getByRole("menu")).toBeVisible();
    await expectAllTranslated(page, serverStrings, "account row menu");
    await page.getByRole("menuitem", { name: /Delete/ }).click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await expectAllTranslated(page, serverStrings, "confirm dialog");
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: /Cancel/ })
      .click();
    await expect(page.getByRole("alertdialog")).toBeHidden();

    await rowMenu.click();
    await page.getByRole("menuitem", { name: /Details/ }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expectAllTranslated(page, serverStrings, "account detail sheet");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();

    await page.goto("/requests");
    await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => undefined);
    await page.locator('main#main tbody tr[tabindex="0"]').first().press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
    await expectAllTranslated(page, serverStrings, "request detail sheet");
    await page.keyboard.press("Escape");
  });
});
