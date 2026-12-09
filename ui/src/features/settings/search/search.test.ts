import { describe, expect, it } from "vitest";
import { translate } from "@/lib/i18n";
import { SETTINGS_SECTIONS } from "../sections/sections";
import {
  buildSettingsIndex,
  hintExcerpt,
  matchesResult,
  matchRanges,
  type SettingsResult,
  searchSettings,
  searchTerms,
} from "./search";
import { SECTION_SEARCH } from "./search-index";

const t = (key: string, params?: Record<string, string | number>) =>
  translate("en", "settings", key, params);

describe("settings search index", () => {
  it("names only keys the locale has, with every placeholder filled", () => {
    for (const section of SETTINGS_SECTIONS) {
      const search = SECTION_SEARCH[section.id];
      const keys = [
        search.hintKey,
        ...search.rows.flatMap((row) => [row.titleKey, row.hintKey]),
      ].filter((key): key is string => key !== undefined);
      for (const key of keys) expect(t(key), `${section.id}: ${key}`).not.toBe(key);
      for (const row of search.rows) {
        if (row.hintKey) expect(t(row.hintKey, row.params), row.hintKey).not.toMatch(/\{\w+\}/);
      }
    }
  });

  it("lists every card and its rows, in page order", () => {
    const index = buildSettingsIndex(t);
    const cards = index.filter((result) => result.rowKey === undefined);
    expect(cards.map((result) => result.section.id)).toEqual(
      SETTINGS_SECTIONS.map((section) => section.id),
    );
    const token = index.find((result) => result.value === "settings-metrics:metrics.token");
    expect(token).toMatchObject({
      page: "server",
      title: "Bearer token",
      context: "Prometheus metrics",
      rowKey: "metrics.token",
    });
  });
});

describe("searchTerms and matchRanges", () => {
  it("folds case, accents and full-width forms", () => {
    expect(searchTerms("  Cài   ĐẶT ")).toEqual(["cai", "dat"]);
    expect(searchTerms("ＡＰＩ")).toEqual(["api"]);
    expect(searchTerms("   ")).toEqual([]);
  });

  it("marks the original text, merged and in order", () => {
    expect(matchRanges("Cài đặt", searchTerms("dat"))).toEqual([[4, 7]]);
    expect(matchRanges("token tokens", ["token"])).toEqual([
      [0, 5],
      [6, 11],
    ]);
    expect(matchRanges("Bearer token", ["bear", "earer"])).toEqual([[0, 6]]);
  });

  it("keeps a Japanese voicing mark apart", () => {
    expect(matchRanges("ガ", searchTerms("カ"))).toEqual([]);
    expect(matchRanges("ガ", searchTerms("ガ"))).toEqual([[0, 1]]);
  });

  it("joins a mark typed apart to its letter", () => {
    // Half-width katakana and a decomposed kana find the composed word.
    expect(matchRanges("サーバー", searchTerms("ｻｰﾊﾞｰ"))).toEqual([[0, 4]]);
    expect(matchRanges("ガ", searchTerms("ガ"))).toEqual([[0, 1]]);
    // A decomposed accent is marked with its letter.
    expect(matchRanges("café", ["cafe"])).toEqual([[0, 5]]);
  });
});

describe("searchSettings", () => {
  const index = buildSettingsIndex(t);

  it("needs every word, in the title or the description", () => {
    const allow = index.find((result) => result.title === "Allow overage") as SettingsResult;
    expect(matchesResult(allow, searchTerms("allow overage"))).toBe(true);
    expect(matchesResult(allow, searchTerms("credits run"))).toBe(true);
    expect(matchesResult(allow, searchTerms("allow proxy"))).toBe(false);
    expect(matchesResult(allow, [])).toBe(false);
  });

  it("groups the results by page in tab order and leaves out empty pages", () => {
    const groups = searchSettings(index, "token");
    expect(groups.map((group) => group.page).slice(0, 2)).toEqual(["requests", "server"]);
    expect(groups[1].items.map((result) => result.title)).toContain("Bearer token");
    expect(searchSettings(index, "overage").map((group) => group.page)).toEqual(["requests"]);
    expect(searchSettings(index, "zzzz")).toEqual([]);
    expect(searchSettings(index, "")).toEqual([]);
  });
});

describe("hintExcerpt", () => {
  const result = (hint: string): SettingsResult =>
    ({ title: "Background usage refresh", hint }) as SettingsResult;

  it("shows nothing when the title holds every word", () => {
    expect(hintExcerpt(result("renews tokens"), searchTerms("usage"))).toBeNull();
  });

  it("keeps a short lead whole", () => {
    const excerpt = hintExcerpt(result("It renews tokens."), searchTerms("tokens"));
    expect(excerpt).toEqual({ text: "It renews tokens.", ranges: [[10, 16]] });
  });

  it("cuts a long lead at a word start, with an ellipsis", () => {
    const hint =
      "How often the proxy checks every account's credits and renews tokens that expire.";
    const excerpt = hintExcerpt(result(hint), searchTerms("tokens"));
    expect(excerpt?.text.startsWith("…")).toBe(true);
    expect(excerpt?.text).toContain("renews tokens that expire.");
    const [start, end] = excerpt?.ranges[0] ?? [0, 0];
    expect(excerpt?.text.slice(start, end)).toBe("tokens");
  });

  it("cuts text without spaces by characters", () => {
    const hint = "代理多久检查一次每个账户的额度，并续订即将过期的令牌。";
    const excerpt = hintExcerpt(
      { title: "后台用量刷新", hint } as SettingsResult,
      searchTerms("令牌"),
    );
    const [start, end] = excerpt?.ranges[0] ?? [0, 0];
    expect(excerpt?.text.slice(start, end)).toBe("令牌");
  });
});
