import {
  Refresh01Icon,
  TimeScheduleIcon,
  TriangleAlertIcon,
  XIcon,
} from "@hugeicons/core-free-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ComponentProps, type JSX, useId, useRef, useState } from "react";
import { ActionError } from "@/components/shared/action-error";
import { ErrorState } from "@/components/shared/error-state";
import { NoticeIconButton, NoticeLine } from "@/components/shared/notice-line";
import { OptionSelect } from "@/components/shared/option-select";
import { RelativeTime } from "@/components/shared/relative-time";
import { SettingsFrame } from "@/components/shared/section-card";
import {
  SaveButton,
  SaveFooter,
  SETTINGS_ROW_X,
  SettingsRow,
  SwitchField,
} from "@/components/shared/settings-rows";
import { useDraftGuard } from "@/components/shared/use-draft-guard";
import { CardPanel } from "@/components/ui/card";
import { Field, FieldError } from "@/components/ui/field";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "@/components/ui/number-field";
import { Skeleton } from "@/components/ui/skeleton";
import { useSavedFlash } from "@/hooks/use-saved-flash";
import { announce } from "@/lib/announce";
import { backupScheduleQuery, updateBackupSchedule } from "@/lib/api/backups";
import { queryKeys } from "@/lib/api/query-keys";
import { serverErrorCode } from "@/lib/api/server-errors";
import type { BackupCadence, BackupSchedule, BackupScheduleUpdate } from "@/lib/api/types";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  CADENCES,
  clampKeep,
  KEEP_MAX,
  KEEP_MIN,
  keepMax,
  messageParts,
  type ScheduleForm,
  scheduleDirty,
  scheduleForm,
} from "./backup-model";

interface RowAria {
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
}

type InvalidField = "cadence" | "keep";
const INVALID_FIELDS: Readonly<Partial<Record<string, InvalidField>>> = {
  invalid_cadence: "cadence",
  invalid_keep: "keep",
};

function seedKey(form: ScheduleForm): string {
  return `${String(form.enabled)}-${form.cadence}-${String(form.keep)}`;
}

function KeepField({
  id,
  value,
  max,
  disabled,
  onValueChange,
  ...aria
}: RowAria & {
  id: string;
  value: number | null;
  max: number;
  disabled: boolean;
  onValueChange: (value: number | null) => void;
}): JSX.Element {
  return (
    <NumberField
      disabled={disabled}
      id={id}
      max={max}
      min={KEEP_MIN}
      onValueChange={(next) => {
        onValueChange(next);
      }}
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

function RunTime({ messageKey, value }: { messageKey: string; value: number }): JSX.Element {
  const { t } = useT("backups");
  const [before, after] = messageParts(t, messageKey, "time");
  return (
    <>
      {before}
      <RelativeTime value={value} />
      {after}
    </>
  );
}

function RunTimes({ schedule }: { schedule: BackupSchedule }): JSX.Element {
  const { t } = useT("backups");
  return (
    <>
      <span className="whitespace-nowrap">
        {schedule.lastRun ? (
          <RunTime messageKey="lastRun" value={schedule.lastRun} />
        ) : (
          t("neverRun")
        )}
      </span>
      {schedule.nextRun ? (
        <>
          {" · "}
          <span className="whitespace-nowrap">
            <RunTime messageKey="nextRun" value={schedule.nextRun} />
          </span>
        </>
      ) : null}
    </>
  );
}

function PruneFailedNotice({
  detail,
  onRetry,
  onDismiss,
}: {
  detail: string;
  onRetry: () => void;
  onDismiss: () => void;
}): JSX.Element {
  const { t } = useT("backups");
  return (
    <NoticeLine
      actions={
        <>
          <NoticeIconButton
            icon={Refresh01Icon}
            label={t("common:actions.retry")}
            onClick={onRetry}
          />
          <NoticeIconButton icon={XIcon} label={t("common:actions.close")} onClick={onDismiss} />
        </>
      }
      data-testid="schedule-prune-failed"
      icon={TriangleAlertIcon}
      variant="warning"
    >
      {t("schedulePruneFailedBody", { detail })}
    </NoticeLine>
  );
}

function FieldRow({
  error,
  disabled,
  ...row
}: Omit<ComponentProps<typeof SettingsRow>, "children" | "className"> & {
  error?: string;
  disabled: boolean;
}): JSX.Element {
  return (
    <Field className="items-stretch gap-0" disabled={disabled} invalid={error !== undefined}>
      <SettingsRow {...row} notice={error ? <FieldError match>{error}</FieldError> : null} />
    </Field>
  );
}

function ScheduleFormCard({
  initial,
  schedule,
}: {
  initial: ScheduleForm;
  schedule: BackupSchedule;
}): JSX.Element {
  const { t } = useT("backups");
  const queryClient = useQueryClient();
  const keepId = useId();
  const [enabled, setEnabled] = useState(initial.enabled);
  const [cadence, setCadence] = useState<BackupCadence>(initial.cadence);
  const [keep, setKeep] = useState<number | null>(initial.keep);
  const [invalid, setInvalid] = useState<InvalidField | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [pruneError, setPruneError] = useState<string | null>(null);
  const savedFlash = useSavedFlash();
  const saveRef = useRef<HTMLButtonElement>(null);

  // Re-seed in place, not by remounting, so focus stays on Save.
  const [seed, setSeed] = useState(() => seedKey(initial));
  if (seed !== seedKey(initial)) {
    setSeed(seedKey(initial));
    setEnabled(initial.enabled);
    setCadence(initial.cadence);
    setKeep(initial.keep);
    setInvalid(null);
  }

  const invalidMessage = (field: InvalidField) =>
    field === "keep" ? t("invalidKeep", { min: KEEP_MIN, max: KEEP_MAX }) : t("invalidCadence");

  const dirty = scheduleDirty(initial, { enabled, cadence, keep });
  useDraftGuard(dirty, {
    message: {
      title: t("discardTitle"),
      description: t("discardBody"),
      confirmLabel: t("discardAction"),
      variant: "danger",
    },
  });

  const save = useMutation({
    mutationFn: updateBackupSchedule,
    onMutate: () => {
      setFailure(null);
      setPruneError(null);
      savedFlash.clear();
    },
    onSuccess: ({ schedule: saved, pruneError: pruneFailed }) => {
      savedFlash.flash();
      if (pruneFailed) setPruneError(pruneFailed);
      else announce(t("scheduleSaved"));
      if (Object.keys(saved).length > 0) {
        queryClient.setQueryData(queryKeys.backups.schedule(), saved);
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.backups.all });
    },
    onError: (error) => {
      const field = INVALID_FIELDS[serverErrorCode(error) ?? ""];
      if (!field) {
        setFailure(error);
        return;
      }
      setInvalid(field);
      announce(invalidMessage(field));
    },
  });

  const submit = () => {
    const body = { enabled, cadence, keep: clampKeep(keep ?? Number.NaN, initial.keep) };
    setKeep(body.keep);
    save.mutate(body);
  };
  // A prune retry saves the stored schedule: a lower unsaved keep would delete more backups.
  const retry = (body?: BackupScheduleUpdate) => {
    saveRef.current?.focus();
    if (save.isPending) return;
    if (body) save.mutate(body);
    else submit();
  };
  const dismiss = (clear: () => void) => {
    clear();
    saveRef.current?.focus();
  };

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (dirty && !save.isPending) submit();
      }}
    >
      <SettingsFrame
        description={t("schedule.description")}
        footer={
          <SaveFooter
            action={
              <SaveButton
                dirty={dirty}
                ref={saveRef}
                saved={savedFlash.saved}
                saving={save.isPending}
                type="submit"
              />
            }
            dirty={dirty}
            saving={save.isPending}
          />
        }
        icon={TimeScheduleIcon}
        id="backup-schedule"
        title={t("schedule.title")}
      >
        {failure ? (
          <CardPanel>
            <ActionError
              error={failure}
              onDismiss={() => {
                dismiss(() => {
                  setFailure(null);
                });
              }}
              onRetry={() => {
                retry();
              }}
            />
          </CardPanel>
        ) : null}
        {pruneError ? (
          <CardPanel>
            <PruneFailedNotice
              detail={pruneError}
              onDismiss={() => {
                dismiss(() => {
                  setPruneError(null);
                });
              }}
              onRetry={() => {
                retry(initial);
              }}
            />
          </CardPanel>
        ) : null}
        <SwitchField
          checked={enabled}
          description={<RunTimes schedule={schedule} />}
          onCheckedChange={(next) => {
            setEnabled(next);
            if (!next) {
              setCadence(initial.cadence);
              setKeep(initial.keep);
              setInvalid(null);
            }
          }}
          title={t("scheduleEnabled")}
        />
        <FieldRow
          control={
            <OptionSelect
              disabled={!enabled}
              onChange={(value) => {
                if (invalid === "cadence") setInvalid(null);
                setCadence(value);
              }}
              options={CADENCES.map((value) => ({ value, label: t(value) }))}
              value={cadence}
            />
          }
          controlWidth="number"
          description={enabled ? undefined : t("scheduleOffHint")}
          disabled={!enabled}
          error={invalid === "cadence" ? invalidMessage("cadence") : undefined}
          title={t("frequency")}
        />
        <FieldRow
          control={
            <KeepField
              disabled={!enabled}
              id={keepId}
              max={keepMax(initial.keep)}
              onValueChange={(value) => {
                if (invalid === "keep") setInvalid(null);
                setKeep(value);
              }}
              value={keep}
            />
          }
          controlWidth="number"
          description={enabled ? t("keepHint") : t("scheduleOffHint")}
          disabled={!enabled}
          error={invalid === "keep" ? invalidMessage("keep") : undefined}
          htmlFor={keepId}
          title={t("keepTitle")}
        />
      </SettingsFrame>
    </form>
  );
}

function LineSkeleton({
  line,
  bar,
  className,
}: {
  line: string;
  bar: string;
  className?: string;
}): JSX.Element {
  return (
    <div className={cn("flex items-center", line, className)}>
      <Skeleton className={bar} />
    </div>
  );
}

function RowSkeleton({
  titleWidth,
  description = false,
  control,
  nowrap = false,
  wrapsNarrow = false,
}: {
  titleWidth: string;
  description?: boolean;
  control: JSX.Element;
  nowrap?: boolean;
  wrapsNarrow?: boolean;
}): JSX.Element {
  return (
    <div
      aria-hidden="true"
      className={cn(
        SETTINGS_ROW_X,
        "@container/settings-row flex items-center justify-between gap-x-8 gap-y-3 py-4",
        nowrap ? "flex-nowrap" : "flex-wrap",
      )}
    >
      <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
        <LineSkeleton bar={cn("h-3.5", titleWidth)} line="h-5" />
        {description ? <LineSkeleton bar="h-3 w-56 max-w-full" line="h-4.5" /> : null}
        {description && wrapsNarrow ? (
          <LineSkeleton bar="h-3 w-28" className="-mt-1 @sm/settings-row:hidden" line="h-4.5" />
        ) : null}
      </div>
      {control}
    </div>
  );
}

const FIELD_SKELETON = "h-8 w-full sm:h-9 sm:pointer-coarse:h-10";

function ScheduleSkeleton(): JSX.Element {
  return (
    <>
      <RowSkeleton
        control={<Skeleton className="h-5.5 w-9.5 shrink-0 rounded-full sm:h-4.5 sm:w-7.5" />}
        description
        nowrap
        titleWidth="w-32"
        wrapsNarrow
      />
      <RowSkeleton
        control={<Skeleton className={cn(FIELD_SKELETON, "@md/settings-row:w-36")} />}
        titleWidth="w-20"
      />
      <RowSkeleton
        control={<Skeleton className={cn(FIELD_SKELETON, "@md/settings-row:w-36")} />}
        description
        titleWidth="w-24"
      />
    </>
  );
}

export function ScheduleCard(): JSX.Element {
  const { t } = useT("backups");
  const query = useQuery(backupScheduleQuery());
  const schedule = query.data;

  if (schedule) return <ScheduleFormCard initial={scheduleForm(schedule)} schedule={schedule} />;

  return (
    <SettingsFrame
      description={t("schedule.description")}
      footer={
        query.isError ? undefined : (
          <Skeleton aria-hidden="true" className="ms-auto h-7 w-18 sm:h-8 sm:pointer-coarse:h-9" />
        )
      }
      icon={TimeScheduleIcon}
      id="backup-schedule"
      title={t("schedule.title")}
    >
      {query.isError ? (
        <ErrorState
          compact
          error={query.error}
          onRetry={() => void query.refetch()}
          title={t("scheduleLoadError")}
        />
      ) : (
        <ScheduleSkeleton />
      )}
    </SettingsFrame>
  );
}
