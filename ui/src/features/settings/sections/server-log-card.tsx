import { useQuery } from "@tanstack/react-query";
import type { JSX } from "react";
import { OptionSelect } from "@/components/shared/option-select";
import { RowNote, SettingsRow } from "@/components/shared/settings-rows";
import { settingsQuery } from "@/lib/api/settings";
import type { LogLevel, Settings } from "@/lib/api/types";
import { useT } from "@/lib/i18n";
import { useInstantValue } from "./general-settings";
import { SECTION_ID } from "./sections";
import { EnvBadge, Hint, RowActionError, SectionQuery, SettingsSection } from "./settings-section";

/** Most detail first, as the server ranks them. */
const LOG_LEVELS: readonly LogLevel[] = ["debug", "info", "warn", "error"];

export function ServerLogCard(): JSX.Element {
  const { t } = useT("settings");
  const query = useQuery(settingsQuery());
  return (
    <SectionQuery id={SECTION_ID.serverLog} query={query} shared title={t("serverLog.title")}>
      {(settings) => <ServerLogForm settings={settings} />}
    </SectionQuery>
  );
}

function ServerLogForm({ settings }: { settings: Settings }): JSX.Element {
  const { t } = useT("settings");
  // Missing (an older server) means the default, info. It saves as it is picked, like the usage
  // refresh interval (useInstantValue).
  const level = useInstantValue<LogLevel>(settings.logLevel ?? "info", (logLevel) => ({
    logLevel,
  }));
  return (
    <SettingsSection id={SECTION_ID.serverLog} title={t("serverLog.title")}>
      <SettingsRow
        control={
          <OptionSelect
            onChange={level.onChange}
            options={LOG_LEVELS.map((value) => ({ value, label: t(`serverLog.${value}`) }))}
            value={level.value}
          />
        }
        description={
          // LOG_LEVEL picks the level again at each start: a change is not kept then.
          <Hint more={t("serverLog.more")}>
            {settings.logLevelFromEnv
              ? t("common:text.joinSentences", {
                  first: t("serverLog.hintEnv"),
                  second: t("serverLog.envNote"),
                })
              : t("serverLog.hint")}
          </Hint>
        }
        notes={
          level.value === "debug" ? (
            <RowNote tone="warning">{t("serverLog.debugWarning")}</RowNote>
          ) : null
        }
        notice={
          level.failure ? (
            <RowActionError
              error={level.failure.error}
              onDismiss={level.failure.dismiss}
              onRetry={level.failure.retry}
            />
          ) : null
        }
        status={settings.logLevelFromEnv ? <EnvBadge name="LOG_LEVEL" /> : undefined}
        title={t("serverLog.level")}
      />
    </SettingsSection>
  );
}
