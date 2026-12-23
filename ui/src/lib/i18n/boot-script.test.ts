import { afterEach, describe, expect, it, vi } from "vitest";
import html from "../../../index.html?raw";
import { getInitialLang, LANG_STORAGE_KEY, LANGS, PSEUDO_LANG } from "./index";

const bootSource = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1];

let runs = 0;

// The number after # makes each URL new, so the import runs the script again.
async function runBootScript(): Promise<string> {
  if (!bootSource) throw new Error("index.html has no inline boot script");
  document.documentElement.lang = "";
  runs += 1;
  await import(
    /* @vite-ignore */ `data:text/javascript,${encodeURIComponent(bootSource)}#${String(runs)}`
  );
  return document.documentElement.lang;
}

function appDocumentLang(): string {
  const lang = getInitialLang();
  return lang === PSEUDO_LANG ? "en" : lang;
}

afterEach(() => {
  localStorage.clear();
  document.documentElement.lang = "en";
  document.documentElement.classList.remove("dark");
  document.documentElement.style.colorScheme = "";
});

describe("index.html boot script", () => {
  it.each(LANGS)("keeps the stored language %s", async (lang) => {
    localStorage.setItem(LANG_STORAGE_KEY, lang);
    expect(await runBootScript()).toBe(lang);
    expect(await runBootScript()).toBe(appDocumentLang());
  });

  it.each([
    [["vi-VN"], "vi"],
    [["pt-PT"], "pt-BR"],
    [["pt-BR", "en-US"], "pt-BR"],
    [["zh-TW", "en"], "zh"],
    [["ja-JP", "en"], "ja"],
    [["fr-FR", "vi-VN"], "vi"],
    [["de-DE"], "en"],
  ])("maps navigator.languages %j to %s like getInitialLang", async (languages, expected) => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(languages);
    expect(await runBootScript()).toBe(expected);
    expect(await runBootScript()).toBe(appDocumentLang());
  });

  it("falls back to navigator.language when navigator.languages is empty", async () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue([]);
    vi.spyOn(navigator, "language", "get").mockReturnValue("pt-BR");
    expect(await runBootScript()).toBe("pt-BR");
    expect(await runBootScript()).toBe(appDocumentLang());
  });

  it("ignores an unknown stored value and detects instead", async () => {
    localStorage.setItem(LANG_STORAGE_KEY, "fr");
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["vi"]);
    expect(await runBootScript()).toBe("vi");
    expect(await runBootScript()).toBe(appDocumentLang());
  });

  it("renders the stored pseudo language as English", async () => {
    localStorage.setItem(LANG_STORAGE_KEY, PSEUDO_LANG);
    expect(await runBootScript()).toBe("en");
  });
});
