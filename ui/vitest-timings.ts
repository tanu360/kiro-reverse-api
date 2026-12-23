import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Reporter, TestModule, TestSpecification } from "vitest/node";
import { BaseSequencer } from "vitest/node";
import { planShards, type TestTimings, timingWeights } from "./src/test/shard-plan";

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const timingsFile = path.join(rootDir, "src/test/test-timings.json");

function readTimings(): TestTimings {
  if (!existsSync(timingsFile)) return {};
  return JSON.parse(readFileSync(timingsFile, "utf8")) as TestTimings;
}

function timingKey(moduleId: string): string {
  return path.relative(rootDir, moduleId).split(path.sep).join("/");
}

export class TimedSequencer extends BaseSequencer {
  private readonly timings = readTimings();

  override shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { shard } = this.ctx.config;
    if (!shard) return Promise.resolve(files);
    const byKey = new Map<string, TestSpecification[]>();
    for (const spec of files) {
      const key = timingKey(spec.moduleId);
      byKey.set(key, [...(byKey.get(key) ?? []), spec]);
    }
    const plan = planShards([...byKey.keys()], this.timings, shard.count);
    return Promise.resolve(plan[shard.index - 1].flatMap((key) => byKey.get(key) ?? []));
  }

  override sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const weight = timingWeights(
      files.map((spec) => timingKey(spec.moduleId)),
      this.timings,
    );
    const failed = (spec: TestSpecification) =>
      this.ctx.cache.getTestSpecificationResult(spec)?.failed === true;
    const sorted = [...files].sort((a, b) => {
      const failedDiff = Number(failed(b)) - Number(failed(a));
      if (failedDiff !== 0) return failedDiff;
      const keyA = timingKey(a.moduleId);
      const keyB = timingKey(b.moduleId);
      return weight(keyB) - weight(keyA) || (keyA < keyB ? -1 : keyA > keyB ? 1 : 0);
    });
    return Promise.resolve(sorted);
  }
}

export default class TimingsReporter implements Reporter {
  onTestRunEnd(testModules: readonly TestModule[]): void {
    const timings: Record<string, number> = {};
    for (const [key, time] of Object.entries(readTimings())) {
      if (existsSync(path.join(rootDir, key))) timings[key] = time;
    }
    for (const testModule of testModules) {
      const d = testModule.diagnostic();
      const total =
        d.environmentSetupDuration +
        d.prepareDuration +
        d.collectDuration +
        d.setupDuration +
        d.duration;
      if (total > 0) timings[timingKey(testModule.moduleId)] = Math.round(total);
    }
    const sorted = Object.fromEntries(
      Object.entries(timings).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    );
    writeFileSync(timingsFile, `${JSON.stringify(sorted, null, 2)}\n`);
  }
}
