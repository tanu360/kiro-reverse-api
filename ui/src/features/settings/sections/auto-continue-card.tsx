import { useQuery } from "@tanstack/react-query";
import { type JSX, useId, useState } from "react";
import { Code } from "@/components/shared/code";
import { SettingsRow, SwitchField } from "@/components/shared/settings-rows";
import { Field, FieldError } from "@/components/ui/field";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "@/components/ui/number-field";
import { settingsQuery } from "@/lib/api/settings";
import type { Settings } from "@/lib/api/types";
import { formatNumber } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { useDraft } from "../lib/dirty";
import { useGeneralSettingsSave } from "./general-settings";
import { SECTION_ID } from "./sections";
import { fillNodes, Hint, SaveFooter, SectionQuery, SettingsSection } from "./settings-section";

const MAX_CONTINUATIONS = 10;
const KIRO_ANSWER_TOKENS = 8192;
const DEFAULT_CONTINUATIONS = 3;

export function AutoContinueCard(): JSX.Element {
  const { t } = useT("settings");
  const query = useQuery(settingsQuery());
  return (
    <SectionQuery id={SECTION_ID.autoContinue} query={query} shared title={t("autoContinue")}>
      {(settings) => <AutoContinueForm settings={settings} />}
    </SectionQuery>
  );
}

interface AriaProps {
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
}

function ContinuationsField({
  id,
  value,
  disabled,
  onValueChange,
  ...aria
}: AriaProps & {
  id: string;
  value: number | null;
  disabled: boolean;
  onValueChange: (value: number | null) => void;
}): JSX.Element {
  return (
    <NumberField
      allowOutOfRange
      disabled={disabled}
      id={id}
      max={MAX_CONTINUATIONS}
      min={1}
      onValueChange={onValueChange}
      step={1}
      value={value}
    >
      <NumberFieldGroup>
        <NumberFieldDecrement />
        <NumberFieldInput {...aria} />
        <NumberFieldIncrement />
      </NumberFieldGroup>
    </NumberField>
  );
}

function AutoContinueForm({ settings }: { settings: Settings }): JSX.Element {
  const { t, lang } = useT("settings");
  const max = formatNumber(MAX_CONTINUATIONS, lang);
  const maxId = useId();
  const draft = useDraft<{ autoContinue: boolean; autoContinueMax: number | null }>({
    autoContinue: settings.autoContinue === true,
    autoContinueMax: settings.autoContinueMax || DEFAULT_CONTINUATIONS,
  });
  const [maxInvalid, setMaxInvalid] = useState(false);
  const { save, feedback } = useGeneralSettingsSave(draft);

  const onSubmit = () => {
    const { autoContinue, autoContinueMax } = draft.value;
    const maxOk =
      autoContinueMax !== null &&
      Number.isInteger(autoContinueMax) &&
      autoContinueMax >= 1 &&
      autoContinueMax <= MAX_CONTINUATIONS;
    if (!autoContinue) {
      setMaxInvalid(false);
      save({
        autoContinue,
        autoContinueMax: maxOk
          ? autoContinueMax
          : (draft.saved.autoContinueMax ?? DEFAULT_CONTINUATIONS),
      });
      return;
    }
    if (!maxOk) {
      setMaxInvalid(true);
      return;
    }
    save({ autoContinue, autoContinueMax });
  };

  return (
    <SettingsSection
      footer={
        <SaveFooter
          dirty={draft.dirty}
          onReload={() => {
            setMaxInvalid(false);
            draft.reload();
          }}
          feedback={feedback}
          serverChanged={draft.serverChanged}
        />
      }
      id={SECTION_ID.autoContinue}
      onSubmit={onSubmit}
      title={t("autoContinue")}
    >
      <SwitchField
        checked={draft.value.autoContinue}
        description={
          <Hint more={t("autoContinueMore")}>
            {t("autoContinueHint", { tokens: formatNumber(KIRO_ANSWER_TOKENS, lang) })}
          </Hint>
        }
        onCheckedChange={(autoContinue) => {
          if (!autoContinue) setMaxInvalid(false);
          draft.set((prev) => ({ ...prev, autoContinue }));
        }}
        title={t("autoContinueEnable")}
      />
      <Field className="items-stretch" disabled={!draft.value.autoContinue} invalid={maxInvalid}>
        <SettingsRow
          control={
            <ContinuationsField
              disabled={!draft.value.autoContinue}
              id={maxId}
              onValueChange={(value) => {
                setMaxInvalid(false);
                draft.set((prev) => ({ ...prev, autoContinueMax: value }));
              }}
              value={draft.value.autoContinueMax}
            />
          }
          controlWidth="number"
          description={fillNodes(t("autoContinueMaxHint", { max }), {
            param: <Code>max_tokens</Code>,
          })}
          htmlFor={maxId}
          title={t("autoContinueMax")}
        >
          {maxInvalid ? (
            <FieldError match>{t("autoContinueMaxInvalid", { max })}</FieldError>
          ) : null}
        </SettingsRow>
      </Field>
    </SettingsSection>
  );
}
