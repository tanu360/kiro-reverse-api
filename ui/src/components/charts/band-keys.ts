// Equal labels (repeated DST hour) would share one d3 band and draw over each other.
export function bandKeys(labels: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return labels.map((label) => {
    const count = seen.get(label) ?? 0;
    seen.set(label, count + 1);
    return count === 0 ? label : `${label}\u0000${String(count)}`;
  });
}
