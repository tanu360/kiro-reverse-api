import {
  Calendar03Icon,
  DashboardSpeed01Icon,
  ListOrderedIcon,
  WeightIcon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import { apiKeysQuery } from "@/lib/api/api-keys";
import { settingsQuery } from "@/lib/api/settings";
import { type TunnelStatus, tunnelQuery } from "@/lib/api/tunnel";
import type { Account, ApiKey, RoutingMode, Settings } from "@/lib/api/types";
import { hasTag } from "./account-metadata";

export const ROUTING_MODES: readonly RoutingMode[] = [
  "least_busy",
  "weighted",
  "priority",
  "reset_first",
];

export const DEFAULT_ROUTING_MODE: RoutingMode = "least_busy";

export const ROUTING_MODE_LABEL: Readonly<Record<RoutingMode, string>> = {
  weighted: "settings:routingMode.weighted",
  priority: "settings:routingMode.priority",
  reset_first: "settings:routingMode.resetFirst",
  least_busy: "settings:routingMode.leastBusy",
};

export const ROUTING_MODE_ICON: Readonly<Record<RoutingMode, IconSvgElement>> = {
  weighted: WeightIcon,
  priority: ListOrderedIcon,
  reset_first: Calendar03Icon,
  least_busy: DashboardSpeed01Icon,
};

export function isRoutingMode(value: unknown): value is RoutingMode {
  return ROUTING_MODES.includes(value as RoutingMode);
}

function selectRoutingMode(settings: Settings): RoutingMode {
  return isRoutingMode(settings.routingMode) ? settings.routingMode : DEFAULT_ROUTING_MODE;
}

export function useRoutingMode(): RoutingMode {
  const { data } = useQuery({ ...settingsQuery(), select: selectRoutingMode });
  return data ?? DEFAULT_ROUTING_MODE;
}

export function useKeysWithOwnRoutingMode(): ApiKey[] {
  const { data: required } = useQuery({ ...settingsQuery(), select: selectRequireApiKey });
  const { data: linkOn } = useQuery({ ...tunnelQuery(), select: selectTunnelEnabled });
  const { data: keys } = useQuery(apiKeysQuery());
  if (!required && !linkOn) return [];
  return (keys ?? []).filter(
    (key) =>
      key.enabled && !key.expired && key.routingMode !== undefined && key.routingMode !== "inherit",
  );
}

function selectRequireApiKey(settings: Settings): boolean {
  return settings.requireApiKey;
}

function selectTunnelEnabled(status: TunnelStatus): boolean {
  return status.enabled;
}

function keyReaches(key: ApiKey, account: Pick<Account, "id" | "tags">): boolean {
  const ids = key.accountIds ?? [];
  const tags = key.accountTags ?? [];
  if (ids.length === 0 && tags.length === 0) return true;
  return ids.includes(account.id) || tags.some((tag) => hasTag(account, tag));
}

export function useRoutingModeInUse(
  mode: RoutingMode,
  account: Pick<Account, "id" | "tags">,
): boolean {
  const global = useRoutingMode();
  const keys = useKeysWithOwnRoutingMode();
  const reads = (used: ApiKey["routingMode"]) =>
    used === mode || (mode === "weighted" && used === "least_busy");
  return reads(global) || keys.some((key) => reads(key.routingMode) && keyReaches(key, account));
}
