export type TestTimings = Readonly<Record<string, number>>;

export function planShards(
  files: readonly string[],
  timings: TestTimings,
  count: number,
): string[][] {
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError(`shard count must be a positive integer, got ${String(count)}`);
  }
  const weight = timingWeights(files, timings);
  const ordered = [...new Set(files)].sort(
    (a, b) => weight(b) - weight(a) || (a < b ? -1 : a > b ? 1 : 0),
  );
  const shards = Array.from({ length: count }, () => ({ files: [] as string[], total: 0 }));
  for (const file of ordered) {
    let target = shards[0];
    for (const shard of shards) {
      if (shard.total < target.total) target = shard;
    }
    target.files.push(file);
    target.total += weight(file);
  }
  return shards.map((shard) => shard.files);
}

export function timingWeights(
  files: readonly string[],
  timings: TestTimings,
): (file: string) => number {
  const recorded = (file: string): number | undefined => {
    const time = Object.hasOwn(timings, file) ? timings[file] : undefined;
    return typeof time === "number" && Number.isFinite(time) && time > 0 ? time : undefined;
  };
  const known = files.map(recorded).filter((time): time is number => time !== undefined);
  const fallback = known.length > 0 ? known.reduce((sum, time) => sum + time, 0) / known.length : 1;
  return (file) => recorded(file) ?? fallback;
}
