import type { PromptFilterConfig, PromptFilterRule } from "@/lib/api/types";
import { isEqual } from "./dirty";
import { compilesInGo } from "./go-regex";

export type RuleKind = "regex" | "lines-containing";

export function isRegexRule(rule: Pick<PromptFilterRule, "type">): boolean {
  return rule.type === "regex";
}

export function newRule(
  type: RuleKind,
  existing: readonly PromptFilterRule[] = [],
  now: number = Date.now(),
): PromptFilterRule {
  let stamp = now;
  while (existing.some((rule) => rule.id === `rule-${String(stamp)}`)) stamp += 1;
  return { id: `rule-${String(stamp)}`, name: "", type, match: "", replace: "", enabled: true };
}

export function regexFails(match: string): boolean {
  return !compilesInGo(match);
}

function normalized(config: PromptFilterConfig): PromptFilterConfig {
  return {
    ...config,
    rules: config.rules.map((rule) => ({ ...rule, replace: rule.replace ?? "" })),
  };
}

export function samePromptFilter(a: PromptFilterConfig, b: PromptFilterConfig): boolean {
  return isEqual(normalized(a), normalized(b));
}

export function promptFilterBody(config: PromptFilterConfig): PromptFilterConfig {
  return {
    filterClaudeCode: config.filterClaudeCode,
    filterEnvNoise: config.filterEnvNoise,
    filterStripBoundaries: config.filterStripBoundaries,
    rules: config.rules,
  };
}
