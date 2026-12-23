import { useQuery } from "@tanstack/react-query";
import { settingsQuery } from "@/lib/api/settings";
import { type TunnelStatus, tunnelQuery } from "@/lib/api/tunnel";
import type { Settings } from "@/lib/api/types";

function selectRequireApiKey(settings: Settings): boolean {
  return settings.requireApiKey;
}

function selectViaLink(status: TunnelStatus): boolean {
  return status.viaLink;
}

// Mirrors proxy/auth.go: a request through the public link always needs a key.
export function useKeyRequiredHere(enabled: boolean): boolean | undefined {
  const required = useQuery({ ...settingsQuery(), enabled, select: selectRequireApiKey });
  const viaLink = useQuery({ ...tunnelQuery(), enabled, select: selectViaLink });
  if (required.data === undefined || viaLink.isPending) return undefined;
  return required.data || viaLink.data === true;
}
