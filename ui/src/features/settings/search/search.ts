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
    settingsSearch?: { query: string; row?: string };
  }
}

export interface SettingsResult {
  value: string;
  section: SettingsSection;
  page: SettingsPageId;
  title: string;
  context: string;
  rowKey?: string;
}

export interface SettingsResultGroup {
  page: SettingsPageId;
  items: SettingsResult[];
}

export function buildSettingsIndex(t: TFunction): SettingsResult[] {
  return SETTINGS_SECTIONS.flatMap((section) => {
    const page = sectionPage(section);
    const card = t(section.titleKey);
    const cardResult: SettingsResult = {
      value: section.id,
      section,
      page,
      title: card,
      context: t(`groups.${section.group}`),
    };
    const rows = SECTION_SEARCH[section.id].map(
      (rowKey): SettingsResult => ({
        value: `${section.id}:${rowKey}`,
        section,
        page,
        title: t(rowKey),
        context: card,
        rowKey,
      }),
    );
    return [cardResult, ...rows];
  });
}

interface Folded {
  text: string;
  starts: number[];
  ends: number[];
}

// U+FF9E/FF9F are letters to Unicode, so the class must list them beside \p{M}.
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

export function searchTerms(query: string): string[] {
  return fold(query).text.split(/\s+/).filter(Boolean);
}

export type Range = readonly [number, number];

export function matchRanges(text: string, terms: readonly string[]): Range[] {
  const folded = fold(text);
  const ranges: [number, number][] = [];
  for (const term of terms) {
    let from = folded.text.indexOf(term);
    while (from !== -1) {
      ranges.push([folded.starts[from], folded.ends[from + term.length - 1]]);
      from = folded.text.indexOf(term, from + term.length);
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([...range]);
  }
  return merged;
}

export function matchesResult(result: SettingsResult, terms: readonly string[]): boolean {
  if (terms.length === 0) return false;
  const title = fold(result.title).text;
  return terms.every((term) => title.includes(term));
}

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
