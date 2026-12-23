import type { CredentialsImportRequest } from "@/lib/api/types";

export function parseApiKeyLines(text: string, region: string): CredentialsImportRequest[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((key) => ({
      kiroApiKey: key,
      authMethod: "api_key",
      region: key.includes("|") ? "" : region,
    }));
}

export function keyRegion(key: string): string | null {
  const bar = key.indexOf("|");
  return bar < 0
    ? null
    : key
        .slice(bar + 1)
        .trim()
        .toLowerCase();
}
