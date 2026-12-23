import { ShieldKeyIcon } from "@hugeicons/core-free-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type JSX, useRef, useState } from "react";
import { ActionError } from "@/components/shared/action-error";
import { ErrorState } from "@/components/shared/error-state";
import { SectionCard, SettingsFrame } from "@/components/shared/section-card";
import {
  SaveButton,
  SaveFooter,
  SETTINGS_ROW_X,
  SwitchField,
} from "@/components/shared/settings-rows";
import { useDraftGuard } from "@/components/shared/use-draft-guard";
import { Skeleton } from "@/components/ui/skeleton";
import { useSavedFlash } from "@/hooks/use-saved-flash";
import { announce } from "@/lib/announce";
import { apiKeysQuery } from "@/lib/api/api-keys";
import { queryKeys } from "@/lib/api/query-keys";
import { settingsQuery, updateSettings } from "@/lib/api/settings";
import { type TunnelStatus, tunnelQuery } from "@/lib/api/tunnel";
import type { Settings } from "@/lib/api/types";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { countEnabledKeys } from "./api-key-form";

function selectLinkOn(status: TunnelStatus): boolean {
  return status.enabled;
}

export function ApiAccessCard(): JSX.Element {
  const { t } = useT("api");
  const queryClient = useQueryClient();
  const settings = useQuery(settingsQuery());
  const keys = useQuery(apiKeysQuery());
  const { data: linkOn } = useQuery({ ...tunnelQuery(), select: selectLinkOn });
  const [draft, setDraft] = useState<boolean | null>(null);
  const savedFlash = useSavedFlash();
  const saveRef = useRef<HTMLButtonElement>(null);

  const saved = settings.data?.requireApiKey ?? false;
  const checked = draft ?? saved;
  const dirty = settings.data !== undefined && checked !== saved;
  const locked = !saved && !checked && keys.data !== undefined && countEnabledKeys(keys.data) === 0;

  useDraftGuard(dirty, {
    message: {
      title: t("access.discardTitle"),
      description: t("access.discardBody"),
      confirmLabel: t("access.discard"),
      cancelLabel: t("access.keepEditing"),
    },
  });

  const save = useMutation({
    mutationFn: (requireApiKey: boolean) => updateSettings({ requireApiKey }),
    onMutate: () => {
      savedFlash.clear();
    },
    onSuccess: (_result, requireApiKey) => {
      queryClient.setQueryData<Settings>(queryKeys.settings.general(), (old) =>
        old ? { ...old, requireApiKey } : old,
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.settings.general() });
      setDraft(null);
      savedFlash.flash();
      announce(t("common:form.saved"));
    },
  });

  const onSave = () => {
    if (save.isPending || !dirty) return;
    save.mutate(checked);
  };

  const failed = save.isError && dirty;

  if (settings.isError) {
    return (
      <SectionCard icon={ShieldKeyIcon} id="api-access" title={t("access.title")}>
        <ErrorState
          compact
          error={settings.error}
          onRetry={() => void settings.refetch()}
          title={t("access.loadFailed")}
        />
      </SectionCard>
    );
  }

  const hint = locked
    ? t("access.enabledApiKeyRequired")
    : checked
      ? t("access.stateOn")
      : linkOn
        ? t("access.stateOffLink")
        : t("access.stateOff");

  return (
    <SettingsFrame
      footer={
        <SaveFooter
          action={
            <SaveButton
              dirty={dirty}
              onClick={onSave}
              ref={saveRef}
              saved={savedFlash.saved}
              saving={save.isPending}
              type="button"
            />
          }
          dirty={dirty}
          saving={save.isPending}
        />
      }
      icon={ShieldKeyIcon}
      id="api-access"
      title={t("access.title")}
    >
      {settings.isPending ? (
        <div aria-hidden="true" className={cn(SETTINGS_ROW_X, "flex flex-col gap-2 py-4")}>
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-3 w-1/2" />
        </div>
      ) : (
        <SwitchField
          checked={checked}
          description={<span data-testid="api-access-state">{hint}</span>}
          disabled={locked || save.isPending}
          notice={
            failed ? (
              <ActionError
                error={save.error}
                onDismiss={() => {
                  save.reset();
                  saveRef.current?.focus();
                }}
                onRetry={() => {
                  saveRef.current?.focus();
                  onSave();
                }}
              />
            ) : null
          }
          onCheckedChange={(next) => {
            setDraft(next);
            savedFlash.clear();
            save.reset();
          }}
          title={t("access.requireApiKey")}
        />
      )}
    </SettingsFrame>
  );
}
