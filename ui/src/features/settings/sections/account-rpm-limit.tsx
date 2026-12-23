import { type JSX, useId, useState } from "react";
import { SettingsRow, SwitchField } from "@/components/shared/settings-rows";
import { Field, FieldError } from "@/components/ui/field";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "@/components/ui/number-field";
import type { Settings } from "@/lib/api/types";
import { formatNumber } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { type Draft, useDraft } from "../lib/dirty";
import { useGeneralSettingsSave } from "./general-settings";
import { Hint, type SaveFeedback, SaveFooter } from "./settings-section";

const MAX_ACCOUNT_RPM_LIMIT = 1000;
const DEFAULT_ACCOUNT_RPM_LIMIT = 20;

interface RpmLimitDraft {
  accountRpmLimit: number | null;
  on?: true;
}

interface RpmLimitForm {
  draft: Draft<RpmLimitDraft>;
  on: boolean;
  shown: number | null;
  invalid: boolean;
  feedback: SaveFeedback;
  setOn: (on: boolean) => void;
  setValue: (value: number | null) => void;
  submit: () => void;
  reload: () => void;
}

function validLimit(value: number | null): value is number {
  return value !== null && Number.isInteger(value) && value >= 1 && value <= MAX_ACCOUNT_RPM_LIMIT;
}

export function useRpmLimitForm(settings: Settings): RpmLimitForm {
  const saved = settings.accountRpmLimit ?? 0;
  const draft = useDraft<RpmLimitDraft>({ accountRpmLimit: saved });
  const [restore, setRestore] = useState<number | null>(saved > 0 ? saved : null);
  const [invalid, setInvalid] = useState(false);
  const { save, feedback } = useGeneralSettingsSave(draft);
  const current = draft.value.accountRpmLimit;
  const on = draft.value.on === true || current !== 0;

  return {
    draft,
    on,
    shown: on ? current : (restore ?? DEFAULT_ACCOUNT_RPM_LIMIT),
    invalid,
    feedback,
    setOn: (next) => {
      setInvalid(false);
      if (next) {
        draft.set({ accountRpmLimit: restore ?? DEFAULT_ACCOUNT_RPM_LIMIT });
        return;
      }
      setRestore(current !== null && current > 0 ? current : null);
      draft.set({ accountRpmLimit: 0 });
    },
    setValue: (value) => {
      setInvalid(false);
      draft.set(value === 0 ? { accountRpmLimit: 0, on: true } : { accountRpmLimit: value });
    },
    submit: () => {
      if (!on) {
        save({ accountRpmLimit: 0 });
        return;
      }
      if (!validLimit(current)) {
        setInvalid(true);
        return;
      }
      setRestore(current);
      save({ accountRpmLimit: current });
    },
    reload: () => {
      setInvalid(false);
      draft.reload();
    },
  };
}

interface AriaProps {
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
}

function PerMinuteField({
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
      max={MAX_ACCOUNT_RPM_LIMIT}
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

export function RpmLimitRows({ form }: { form: RpmLimitForm }): JSX.Element {
  const { t, lang } = useT("settings");
  const id = useId();
  const max = formatNumber(MAX_ACCOUNT_RPM_LIMIT, lang);
  return (
    <>
      <SwitchField
        checked={form.on}
        description={<Hint more={t("rpmLimitMore")}>{t("rpmLimitHint")}</Hint>}
        onCheckedChange={form.setOn}
        title={t("rpmLimit")}
      />
      <Field className="items-stretch" disabled={!form.on} invalid={form.invalid}>
        <SettingsRow
          control={
            <PerMinuteField
              disabled={!form.on}
              id={id}
              onValueChange={form.setValue}
              value={form.shown}
            />
          }
          controlWidth="number"
          description={t("rpmLimitPerMinuteHint", { max })}
          htmlFor={id}
          title={t("rpmLimitPerMinute")}
        >
          {form.invalid ? <FieldError match>{t("rpmLimitInvalid", { max })}</FieldError> : null}
        </SettingsRow>
      </Field>
    </>
  );
}

export function RpmLimitFooter({ form }: { form: RpmLimitForm }): JSX.Element {
  return (
    <SaveFooter
      dirty={form.draft.dirty}
      onReload={form.reload}
      feedback={form.feedback}
      serverChanged={form.draft.serverChanged}
    />
  );
}
