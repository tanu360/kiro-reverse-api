export const DEFAULT_REGION = "us-east-1";

const REGION_RE = /^[a-z]{2}(?:-[a-z0-9]+)+-[0-9]+$/;

export function parseRegion(raw: string): { ok: true; region: string } | { ok: false } {
  const region = raw.trim().toLowerCase();
  if (!region) return { ok: true, region: DEFAULT_REGION };
  return REGION_RE.test(region) ? { ok: true, region } : { ok: false };
}
