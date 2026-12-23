import type { JSX } from "react";
import { OptionSelect } from "@/components/shared/option-select";
import { SettingsRow } from "@/components/shared/settings-rows";
import { type TFunction, useT } from "@/lib/i18n";
import { useInstantValue } from "./general-settings";
import { RowActionError } from "./settings-section";

/** The intervals the select offers, in minutes; 0 is off. The server takes 0 or 5..1440. */
const REFRESH_PRESETS: readonly number[] = [0, 5, 10, 15, 30, 60, 120, 360, 720, 1440];

/** "Off", "Every 15 minutes", "Every 6 hours". */
function intervalLabel(minutes: number, t: TFunction): string {
  if (minutes === 0) return t("usageRefresh.off");
  if (minutes % 60 === 0) return t("usageRefresh.hours", { count: minutes / 60 });
  return t("usageRefresh.minutes", { count: minutes });
}

/**
 * How often the background sweep refreshes every account's usage and tokens; 0 is off. It saves
 * as it is picked, like the switch above it (useInstantValue).
 */
export function UsageRefreshRow({ saved }: { saved: number }): JSX.Element {
  const { t } = useT("settings");
  const interval = useInstantValue(saved, (minutes) => ({ usageRefreshIntervalMinutes: minutes }));
  // The API also takes values the presets lack (45); keep a stored one visible, in order.
  const shown = REFRESH_PRESETS.includes(interval.value)
    ? REFRESH_PRESETS
    : [...REFRESH_PRESETS, interval.value].sort((a, b) => a - b);
  return (
    <SettingsRow
      control={
        <OptionSelect
          onChange={interval.onChange}
          options={shown.map((minutes) => ({ value: minutes, label: intervalLabel(minutes, t) }))}
          value={interval.value}
        />
      }
      description={t("usageRefresh.hint")}
      notice={
        interval.failure ? (
          <RowActionError
            error={interval.failure.error}
            onDismiss={interval.failure.dismiss}
            onRetry={interval.failure.retry}
          />
        ) : null
      }
      title={t("usageRefresh.title")}
    />
  );
}
