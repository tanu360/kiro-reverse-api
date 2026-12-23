import type { ModelMappingRule } from "@/lib/api/types";

export interface MappingRow {
  id: string;
  key: string;
  value: string;
}

let nextRowId = 0;

export function newRowId(): string {
  nextRowId += 1;
  return `mapping-${nextRowId}`;
}

export function rowsFromRules(
  rules: readonly ModelMappingRule[],
  previous: readonly MappingRow[] = [],
): MappingRow[] {
  return rules.map((rule, i) => {
    const before = previous[i];
    const same =
      before !== undefined &&
      before.key.toLowerCase() === rule.key.toLowerCase() &&
      before.value === rule.value;
    return { id: same ? before.id : newRowId(), key: rule.key, value: rule.value };
  });
}

export function sameMappings(a: readonly MappingRow[], b: readonly MappingRow[]): boolean {
  return (
    a.length === b.length && a.every((row, i) => row.key === b[i].key && row.value === b[i].value)
  );
}

export function prepareMappings(rows: readonly MappingRow[]): {
  mappings: ModelMappingRule[];
  rowIndexes: number[];
} {
  const mappings: ModelMappingRule[] = [];
  const rowIndexes: number[] = [];
  rows.forEach((row, index) => {
    const key = row.key.trim();
    const value = row.value.trim();
    if (!key && !value) return;
    mappings.push({ key, value });
    rowIndexes.push(index);
  });
  return { mappings, rowIndexes };
}

export function localRowForServerIndex(
  rowIndexes: readonly number[],
  index: number | null | undefined,
): number | null {
  if (index === null || index === undefined || index < 0 || index >= rowIndexes.length) {
    return null;
  }
  return rowIndexes[index];
}

export function moveRow<T>(rows: readonly T[], from: number, to: number): readonly T[] {
  if (from === to || from < 0 || to < 0 || from >= rows.length || to >= rows.length) return rows;
  const next = [...rows];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}
