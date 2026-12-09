import type { TFunction } from "@/lib/i18n";
import {
  SETTINGS_PAGES,
  SETTINGS_SECTIONS,
  type SettingsPageId,
  type SettingsSection,
  sectionPage,
} from "../sections/sections";
import { SECTION_SEARCH } from "./search-index";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /**
     * A search result opened on another Settings page: the query, so the field keeps it there, and
     * the title key of the row to land on (none for a whole card).
     */
    settingsSearch?: { query: string; row?: string };
  }
}

/** A place the settings search can take you: a card, or one row in it. */
export interface SettingsResult {
  /** Unique: the card id, then the row's title key for a row. */
  value: string;
  section: SettingsSection;
  page: SettingsPageId;
  /** The card's or the row's title, as the page shows it. */
  title: string;
  /** For a row, its card's title; for a card, its nav group. */
  context: string;
  /** The description, searched too. */
  hint?: string;
  /** For a row, the locale key of its title (how the page finds it); undefined for a card. */
  rowKey?: string;
}

export interface SettingsResultGroup {
  page: SettingsPageId;
  items: SettingsResult[];
}

/** Every card and row in page order, in the current language. */
export function buildSettingsIndex(t: TFunction): SettingsResult[] {
  return SETTINGS_SECTIONS.flatMap((section) => {
    const search = SECTION_SEARCH[section.id];
    const page = sectionPage(section);
    const card = t(section.titleKey);
    const cardResult: SettingsResult = {
      value: section.id,
      section,
      page,
      title: card,
      context: t(`groups.${section.group}`),
      hint: search.hintKey ? t(search.hintKey) : undefined,
    };
    const rows = search.rows.map(
      (row): SettingsResult => ({
        value: `${section.id}:${row.titleKey}`,
        section,
        page,
        title: t(row.titleKey),
        context: card,
        hint: row.hintKey ? t(row.hintKey, row.params) : undefined,
        rowKey: row.titleKey,
      }),
    );
    return [cardResult, ...rows];
  });
}

/**
 * Text folded for matching, with where each folded character came from: lower case, Latin accents
 * dropped (Vietnamese and Portuguese read the same typed with or without them), full-width forms
 * made plain (NFKD). Other marks are put back on their letter (NFC), so ガ still differs from カ.
 */
interface Folded {
  text: string;
  /** Per folded UTF-16 unit, the range of the original text it came from. */
  starts: number[];
  ends: number[];
}

/**
 * A character with the marks that follow it, folded as one: NFC puts a voicing mark typed apart
 * (half-width ﾊﾞ, a pasted カ + U+3099) back on its kana, and a dropped accent stays inside its
 * letter's range. U+FF9E and U+FF9F, the half-width voicing marks, are letters to Unicode.
 */
const CLUSTER = /\P{M}[\p{M}ﾞﾟ]*|[\p{M}ﾞﾟ]+/gu;

function fold(text: string): Folded {
  let folded = "";
  const starts: number[] = [];
  const ends: number[] = [];
  for (const match of text.matchAll(CLUSTER)) {
    const cluster = match[0];
    const plain = cluster
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .normalize("NFC")
      .toLowerCase()
      .replace(/đ/g, "d");
    for (let unit = 0; unit < plain.length; unit++) {
      starts.push(match.index);
      ends.push(match.index + cluster.length);
    }
    folded += plain;
  }
  return { text: folded, starts, ends };
}

/** The query's words, folded; empty for a blank query. */
export function searchTerms(query: string): string[] {
  return fold(query).text.split(/\s+/).filter(Boolean);
}

/** A matched span of the original text, [start, end). */
export type Range = readonly [number, number];

/** Every place a term occurs in `text`, sorted and merged. */
export function matchRanges(text: string, terms: readonly string[]): Range[] {
  const folded = fold(text);
  const ranges: Array<[number, number]> = [];
  for (const term of terms) {
    let from = folded.text.indexOf(term);
    while (from !== -1) {
      ranges.push([folded.starts[from], folded.ends[from + term.length - 1]]);
      from = folded.text.indexOf(term, from + term.length);
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([...range]);
  }
  return merged;
}

/** Every word of the query appears in the title or the description. */
export function matchesResult(result: SettingsResult, terms: readonly string[]): boolean {
  if (terms.length === 0) return false;
  const text = fold(result.hint ? `${result.title}\n${result.hint}` : result.title).text;
  return terms.every((term) => text.includes(term));
}

/** The results for a query, grouped by page in tab order; pages without one are left out. */
export function searchSettings(
  index: readonly SettingsResult[],
  query: string,
): SettingsResultGroup[] {
  const terms = searchTerms(query);
  return SETTINGS_PAGES.map((page) => ({
    page,
    items: index.filter((result) => result.page === page && matchesResult(result, terms)),
  })).filter((group) => group.items.length > 0);
}

/** About how much text stays before the first match when a description is cut to show it. */
const LEAD = 16;

/**
 * The description cut so its first match is in view, when the title alone does not explain the
 * hit: the text from a word start shortly before the match, with an ellipsis in front.
 */
export function hintExcerpt(
  result: SettingsResult,
  terms: readonly string[],
): { text: string; ranges: Range[] } | null {
  if (!result.hint || terms.every((term) => fold(result.title).text.includes(term))) return null;
  const ranges = matchRanges(result.hint, terms);
  if (ranges.length === 0) return null;
  const first = ranges[0][0];
  if (first <= LEAD) return { text: result.hint, ranges };
  // Cut at a word start LEAD to 2 × LEAD characters before the match; text without spaces
  // (Chinese, Japanese) cuts LEAD characters before it.
  const space = result.hint.lastIndexOf(" ", first - LEAD);
  const cut = space !== -1 && first - space <= LEAD * 2 ? space + 1 : first - LEAD;
  const shift = cut - 1;
  return {
    text: `…${result.hint.slice(cut)}`,
    ranges: ranges.map(([start, end]): Range => [start - shift, end - shift]),
  };
}
