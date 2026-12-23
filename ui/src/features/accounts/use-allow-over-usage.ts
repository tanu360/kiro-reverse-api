import { useQuery } from "@tanstack/react-query";
import { settingsQuery } from "@/lib/api/settings";
import type { Settings } from "@/lib/api/types";

function selectAllowOverUsage(settings: Settings): boolean {
  return settings.allowOverUsage === true;
}

export function useAllowOverUsage(): boolean {
  const { data } = useQuery({ ...settingsQuery(), select: selectAllowOverUsage });
  return data ?? false;
}
