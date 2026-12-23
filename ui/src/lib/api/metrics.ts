import { queryOptions } from "@tanstack/react-query";
import { apiRequest } from "./client";
import { queryKeys } from "./query-keys";

export interface MetricsSettings {
  enabled: boolean;
  token: string;
  path: string;
}

async function getMetricsSettings(): Promise<MetricsSettings> {
  const res = await apiRequest<Partial<MetricsSettings>>("/metrics");
  return { enabled: res.enabled === true, token: res.token ?? "", path: res.path ?? "/metrics" };
}

export function metricsQuery() {
  return queryOptions({ queryKey: queryKeys.settings.metrics(), queryFn: getMetricsSettings });
}

export function updateMetricsSettings(body: {
  enabled?: boolean;
  regenerate?: boolean;
}): Promise<MetricsSettings> {
  return apiRequest("/metrics", { method: "POST", body });
}
