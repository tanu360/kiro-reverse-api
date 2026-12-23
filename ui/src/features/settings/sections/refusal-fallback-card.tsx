import { CircleOffIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import type { JSX } from "react";
import { ModelLogo } from "@/components/shared/model-logo";
import { OptionSelect } from "@/components/shared/option-select";
import { SettingsRow } from "@/components/shared/settings-rows";
import { keyModelsQuery } from "@/lib/api/api-keys";
import { settingsQuery } from "@/lib/api/settings";
import type { Settings } from "@/lib/api/types";
import { useT } from "@/lib/i18n";
import { useInstantValue } from "./general-settings";
import { SECTION_ID } from "./sections";
import { Hint, RowActionError, SectionQuery, SettingsSection } from "./settings-section";

/** The select's value for no fallback model; the server stores an empty name. */
const OFF = "off";

export function RefusalFallbackCard(): JSX.Element {
  const { t } = useT("settings");
  const query = useQuery(settingsQuery());
  return (
    <SectionQuery id={SECTION_ID.refusalFallback} query={query} shared title={t("refusalFallback")}>
      {(settings) => <RefusalFallbackForm settings={settings} />}
    </SectionQuery>
  );
}

function RefusalFallbackForm({ settings }: { settings: Settings }): JSX.Element {
  const { t } = useT("settings");
  const model = useInstantValue(settings.refusalFallbackModel, (refusalFallbackModel) => ({
    refusalFallbackModel,
  }));
  const offered = useQuery(keyModelsQuery()).data ?? [];
  // A saved model stays listed while the list loads, and when no account offers it any more.
  const models =
    !model.value || offered.includes(model.value) ? offered : [model.value, ...offered];
  return (
    <SettingsSection id={SECTION_ID.refusalFallback} title={t("refusalFallback")}>
      <SettingsRow
        control={
          <OptionSelect
            onChange={(next) => model.onChange(next === OFF ? "" : next)}
            options={[
              {
                value: OFF,
                label: t("refusalFallback.off"),
                shortLabel: t("refusalFallback.offShort"),
                icon: <HugeiconsIcon aria-hidden="true" icon={CircleOffIcon} />,
              },
              ...models.map((name) => ({
                value: name,
                label: name,
                icon: <ModelLogo model={name} />,
              })),
            ]}
            value={model.value || OFF}
          />
        }
        description={<Hint more={t("refusalFallbackMore")}>{t("refusalFallbackHint")}</Hint>}
        notice={
          model.failure ? (
            <RowActionError
              error={model.failure.error}
              onDismiss={model.failure.dismiss}
              onRetry={model.failure.retry}
            />
          ) : null
        }
        title={t("refusalFallbackModel")}
      />
    </SettingsSection>
  );
}
