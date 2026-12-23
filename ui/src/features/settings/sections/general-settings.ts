import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { queryKeys } from "@/lib/api/query-keys";
import { updateSettings } from "@/lib/api/settings";
import type { Settings, SettingsPatch } from "@/lib/api/types";
import type { Draft } from "../lib/dirty";
import { type SaveFeedback, useSectionSave } from "./settings-section";

// POST /settings is a non-atomic patch, so each card sends only its own fields.
export function useGeneralSettingsSave<D>(draft: Draft<D>): {
  save: (patch: D & SettingsPatch) => void;
  feedback: SaveFeedback;
} {
  const queryClient = useQueryClient();
  return useSectionSave((patch: D & SettingsPatch) => updateSettings(patch), {
    onSaved: (patch) => {
      draft.commit(patch);
      writeSettingsCache(queryClient, patch);
    },
  });
}

function writeSettingsCache(
  queryClient: ReturnType<typeof useQueryClient>,
  patch: SettingsPatch,
): void {
  queryClient.setQueryData<Settings>(queryKeys.settings.general(), (old) =>
    old ? { ...old, ...patch } : old,
  );
  void queryClient.invalidateQueries({ queryKey: queryKeys.settings.general() });
}

type SwitchSetting = {
  [K in keyof SettingsPatch]-?: NonNullable<SettingsPatch[K]> extends boolean ? K : never;
}[keyof SettingsPatch];

interface InstantFailure {
  error: unknown;
  retry: () => void;
  dismiss: () => void;
}

export function useInstantValue<T extends boolean | number | string>(
  saved: T,
  toPatch: (value: T) => SettingsPatch,
): { value: T; onChange: (value: T) => void; failure: InstantFailure | null } {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<T | null>(null);
  const [attempt, setAttempt] = useState<T | null>(null);
  const { save, saving, feedback } = useSectionSave(
    (patch: SettingsPatch) => updateSettings(patch),
    {
      onSaved: (patch) => {
        writeSettingsCache(queryClient, patch);
        setPending(null);
      },
      onFailed: () => {
        setPending(null);
      },
    },
  );
  const value = pending ?? saved;
  const { error, dismiss } = feedback;
  const lastSaved = useRef(saved);
  useEffect(() => {
    if (lastSaved.current === saved) return;
    lastSaved.current = saved;
    if (error != null) dismiss();
  }, [saved, error, dismiss]);
  const onChange = (next: T) => {
    if (saving || next === value) return;
    setPending(next);
    setAttempt(next);
    save(toPatch(next));
  };
  return {
    value,
    onChange,
    failure:
      error != null && attempt !== null
        ? {
            error,
            retry: () => {
              onChange(attempt);
            },
            dismiss,
          }
        : null,
  };
}

export function useInstantSetting(
  key: SwitchSetting,
  saved: boolean,
): {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  failure: InstantFailure | null;
} {
  const setting = useInstantValue(saved, (checked) => ({ [key]: checked }));
  return {
    checked: setting.value,
    onCheckedChange: setting.onChange,
    failure: setting.failure,
  };
}
