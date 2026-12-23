import { useQuery } from "@tanstack/react-query";
import { type JSX, useCallback } from "react";
import { accountForecastQuery } from "@/lib/api/accounts";
import type { AccountForecast, AccountForecastResponse } from "@/lib/api/types";
import { dateTimeFormat, formatRelativeTime, unixToDate } from "@/lib/format";
import type { Lang, TFunction } from "@/lib/i18n";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { formatCreditAmount } from "./account-model";

const LEFT_OVER_MIN = 1;

export function useAccountForecast(accountId: string): AccountForecast | undefined {
  // A stable select runs once per fetch, not on every render of every row.
  const select = useCallback(
    (res: AccountForecastResponse) => res.forecasts?.[accountId],
    [accountId],
  );
  const { data } = useQuery({ ...accountForecastQuery(), select });
  return data;
}

function selectWindowDays(res: AccountForecastResponse): number {
  return res.windowDays;
}

function useForecastWindow(): number {
  const { data } = useQuery({ ...accountForecastQuery(), select: selectWindowDays });
  return data ?? 7;
}

function formatDay(unixSec: number, lang: Lang): string {
  return dateTimeFormat(lang, { dateStyle: "medium" }).format(unixToDate(unixSec));
}

export function forecastHint(
  forecast: AccountForecast | undefined,
  t: TFunction,
  lang: Lang,
  nowMs: number = Date.now(),
): string | null {
  if (forecast?.status !== "runs_out" || !forecast.depletesAt) return null;
  return t("forecast.hint", { relative: formatRelativeTime(forecast.depletesAt, lang, nowMs) });
}

export function forecastSentence(
  forecast: AccountForecast | undefined,
  windowDays: number,
  t: TFunction,
  lang: Lang,
  nowMs: number = Date.now(),
): string | null {
  if (!forecast) return null;
  const rate = formatCreditAmount(forecast.burnPerDay, lang);
  switch (forecast.status) {
    case "runs_out":
      if (!forecast.depletesAt) return null;
      return t("forecast.runsOut", {
        rate,
        relative: formatRelativeTime(forecast.depletesAt, lang, nowMs),
        date: formatDay(forecast.depletesAt, lang),
      });
    case "lasts":
      return forecast.leftAtReset >= LEFT_OVER_MIN
        ? t("forecast.lastsLeftOver", {
            rate,
            left: formatCreditAmount(forecast.leftAtReset, lang),
          })
        : t("forecast.lasts", { rate });
    case "idle":
      return t("forecast.idle", { days: windowDays });
    default:
      return null;
  }
}

export function ForecastLine({
  accountId,
  className,
}: {
  accountId: string;
  className?: string;
}): JSX.Element | null {
  const { t, lang } = useT("accounts");
  const forecast = useAccountForecast(accountId);
  const windowDays = useForecastWindow();
  const text = forecastSentence(forecast, windowDays, t, lang);
  if (!text) return null;
  return (
    <p
      className={cn(
        "text-meta",
        forecast?.status === "runs_out" ? "text-warning-foreground" : "text-muted-foreground",
        className,
      )}
      data-slot="account-forecast"
    >
      {text}
    </p>
  );
}
