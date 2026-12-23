import { useQuery } from "@tanstack/react-query";
import type { JSX } from "react";
import { ModelLogo } from "@/components/shared/model-logo";
import { SettingsRow } from "@/components/shared/settings-rows";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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

type AriaProps = { "aria-labelledby"?: string; "aria-describedby"?: string };

/** The model select. The row's label and description (SettingsRow) go to the trigger. */
function FallbackModelSelect({
  value,
  onChange,
  ...aria
}: AriaProps & { value: string; onChange: (model: string) => void }): JSX.Element {
  const { t } = useT("settings");
  const offered = useQuery(keyModelsQuery()).data ?? [];
  // A saved model stays listed while the list loads, and when no account offers it any more.
  const models = !value || offered.includes(value) ? offered : [value, ...offered];
  const items = [
    { value: OFF, label: t("refusalFallback.off") },
    ...models.map((model) => ({ value: model, label: model })),
  ];
  return (
    <Select
      items={items}
      onValueChange={(next) => {
        if (typeof next === "string") onChange(next === OFF ? "" : next);
      }}
      value={value || OFF}
    >
      <SelectTrigger {...aria}>
        <SelectValue />
      </SelectTrigger>
      <SelectPopup>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.value === OFF ? null : <ModelLogo model={item.value} />}
            {item.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

function RefusalFallbackForm({ settings }: { settings: Settings }): JSX.Element {
  const { t } = useT("settings");
  const model = useInstantValue(settings.refusalFallbackModel, (refusalFallbackModel) => ({
    refusalFallbackModel,
  }));
  return (
    <SettingsSection id={SECTION_ID.refusalFallback} title={t("refusalFallback")}>
      <SettingsRow
        control={<FallbackModelSelect onChange={model.onChange} value={model.value} />}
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
