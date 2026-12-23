import type { Account } from "@/lib/api/types";

export const MAX_NOTES = 2000;
export const MAX_TAGS = 10;
// Counted in code points, as the server counts runes.
export const MAX_TAG_LENGTH = 24;

// Must match the server: isAccountTagSeparator also splits on the CJK commas.
const TAG_SEPARATOR = /[,，、]/;
const TAG_SEPARATORS = /[,，、]/g;

function cleanTag(raw: string): string {
  return (
    raw
      // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it strips.
      .replace(/[\u0000-\u001f\u007f-\u009f]/g, (char) => (/\s/.test(char) ? " " : ""))
      .replace(TAG_SEPARATORS, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

function codePoints(text: string): number {
  return [...text].length;
}

export function tagKey(tag: string): string {
  return tag.toLowerCase();
}

export function normalizeTag(raw: string): string {
  return [...cleanTag(raw)].slice(0, MAX_TAG_LENGTH).join("").trim();
}

export function normalizeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const tag = normalizeTag(raw);
    if (!tag || seen.has(tagKey(tag))) continue;
    seen.add(tagKey(tag));
    out.push(tag);
    if (out.length === MAX_TAGS) break;
  }
  return out;
}

type TagInputError = { kind: "tooMany" } | { kind: "tooLong"; tag: string };

export function parseTagInput(text: string): { tags: string[]; error?: TagInputError } {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const piece of text.split(TAG_SEPARATOR)) {
    const tag = cleanTag(piece);
    if (!tag) continue;
    if (codePoints(tag) > MAX_TAG_LENGTH) return { tags, error: { kind: "tooLong", tag } };
    if (seen.has(tagKey(tag))) continue;
    seen.add(tagKey(tag));
    tags.push(tag);
  }
  if (tags.length > MAX_TAGS) return { tags, error: { kind: "tooMany" } };
  return { tags };
}

export function hasTag(account: Pick<Account, "tags">, tag: string): boolean {
  const key = tagKey(tag);
  return (account.tags ?? []).some((existing) => tagKey(existing) === key);
}

export interface FieldSelection {
  start: number;
  end: number;
}

export function editMaskedText(
  real: string,
  masked: string,
  next: string,
  selection: FieldSelection | null,
): string {
  let same = 0;
  while (same < masked.length && same < next.length && masked[same] === next[same]) same += 1;
  const start = Math.min(same, selection?.start ?? same, selection?.end ?? same);
  const selectionEnd = Math.max(start, selection?.start ?? start, selection?.end ?? start);
  const maxKept = Math.max(0, Math.min(masked.length - selectionEnd, next.length - start));
  let kept = 0;
  while (kept < maxKept && masked[masked.length - 1 - kept] === next[next.length - 1 - kept]) {
    kept += 1;
  }
  const cut = masked.length - kept;
  const typed = next.slice(start, next.length - kept);
  if (start === 0 && cut === masked.length) return typed;
  const after = masked.slice(start);
  if (real.endsWith(after)) {
    return real.slice(0, real.length - after.length) + typed + masked.slice(cut);
  }
  const before = masked.slice(0, cut);
  if (real.startsWith(before)) return masked.slice(0, start) + typed + real.slice(cut);
  return real;
}
