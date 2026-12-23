import { queryOptions } from "@tanstack/react-query";
import type { TFunction } from "@/lib/i18n";
import { apiRequest } from "./client";
import { withDetail } from "./server-errors";

export type AlertChannelType = "webhook" | "telegram" | "discord" | "slack" | "lark";

export const ALERT_CHANNEL_TYPES: readonly AlertChannelType[] = [
  "webhook",
  "telegram",
  "discord",
  "slack",
  "lark",
];

export interface AlertDelivery {
  ts: number;
  ok: boolean;
  status: number;
  attempts: number;
  event: string;
  error?: string;
  errorCode?: string;
  errorDetail?: string;
}

export function alertDeliveryErrorText(
  result: Pick<AlertDelivery, "status" | "error" | "errorCode" | "errorDetail">,
  t: TFunction,
): string {
  switch (result.errorCode) {
    case "timeout":
      return t("errors:alertDelivery.timeout");
    case "http_status":
      return withDetail(
        t("errors:alertDelivery.httpStatus", { status: result.status }),
        result.errorDetail,
        t,
      );
    case "network":
      return withDetail(t("errors:alertDelivery.network"), result.errorDetail, t);
    case "rejected":
      return withDetail(t("errors:alertDelivery.rejected"), result.errorDetail, t);
    case "signature":
      return withDetail(t("errors:alertDelivery.signature"), result.errorDetail, t);
    default:
      return result.error ?? "";
  }
}

export interface AlertChannel {
  id: string;
  type: AlertChannelType;
  name: string;
  enabled: boolean;
  chatId?: string;
  targetHint: string;
  urlSet: boolean;
  botTokenSet: boolean;
  secretSet: boolean;
  lastResult: AlertDelivery | null;
}

export interface AlertsConfig {
  accountUsage: boolean;
  poolUsage: boolean;
  accountBanned: boolean;
  allUnavailable: boolean;
  accountThresholds: number[];
  poolThresholds: number[];
  poolCooldownMinutes: number;
  channels: AlertChannel[];
  dailySummary: boolean;
  dailySummaryMinute: number;
  dailySummaryLastSent: number;
}

export interface AlertChannelInput {
  id?: string;
  type: AlertChannelType;
  name: string;
  enabled: boolean;
  url?: string;
  botToken?: string;
  chatId?: string;
  secret?: string;
  clearSecret?: boolean;
}

export interface AlertsUpdate {
  accountUsage?: boolean;
  poolUsage?: boolean;
  accountBanned?: boolean;
  allUnavailable?: boolean;
  accountThresholds?: number[];
  poolThresholds?: number[];
  poolCooldownMinutes?: number;
  channels?: AlertChannelInput[];
  dailySummary?: boolean;
  dailySummaryMinute?: number;
}

export const alertsQueryKey = ["settings", "alerts"] as const;

async function getAlerts(): Promise<AlertsConfig> {
  const res = await apiRequest<AlertsConfig>("/alerts");
  return { ...res, channels: res.channels ?? [] };
}

export function alertsQuery() {
  return queryOptions({ queryKey: alertsQueryKey, queryFn: getAlerts });
}

export async function updateAlerts(patch: AlertsUpdate): Promise<AlertsConfig> {
  const res = await apiRequest<AlertsConfig>("/alerts", { method: "POST", body: patch });
  return { ...res, channels: res.channels ?? [] };
}

export function testAlertChannel(channelId: string): Promise<AlertDelivery> {
  return apiRequest("/alerts/test", { method: "POST", body: { channelId } });
}

interface DailySummaryTestResult extends AlertDelivery {
  channelId: string;
}

export interface DailySummaryTestResponse {
  results: DailySummaryTestResult[];
  title: string;
  text: string;
}

export function testDailySummary(): Promise<DailySummaryTestResponse> {
  return apiRequest("/alerts/daily-summary/test", { method: "POST" });
}
