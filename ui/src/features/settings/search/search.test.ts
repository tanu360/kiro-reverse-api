import { describe, expect, it } from "vitest";
import { translate } from "@/lib/i18n";
import { SETTINGS_SECTIONS } from "../sections/sections";
import {
  buildSettingsIndex,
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
  it("names only keys the locale has", () => {
    for (const section of SETTINGS_SECTIONS) {
      for (const key of SECTION_SEARCH[section.id]) {
        expect(t(key), `${section.id}: ${key}`).not.toBe(key);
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

  it("needs every word in the title, never in the description", () => {
    const allow = index.find((result) => result.title === "Allow overage") as SettingsResult;
    expect(matchesResult(allow, searchTerms("allow overage"))).toBe(true);
    // "…after their credits run out." is the row's description.
    expect(matchesResult(allow, searchTerms("credits run"))).toBe(false);
    expect(matchesResult(allow, searchTerms("allow proxy"))).toBe(false);
    expect(matchesResult(allow, [])).toBe(false);
  });

  it("groups the results by page in tab order and leaves out empty pages", () => {
    const groups = searchSettings(index, "account");
    expect(groups.map((group) => group.page)).toEqual(["requests", "security"]);
    expect(groups[1].items.map((result) => result.title)).toContain("Account banned");
    expect(searchSettings(index, "overage").map((group) => group.page)).toEqual(["requests"]);
    expect(searchSettings(index, "zzzz")).toEqual([]);
    expect(searchSettings(index, "")).toEqual([]);
  });
});
