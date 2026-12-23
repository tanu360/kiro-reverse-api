import {
  Alert02Icon,
  CheckIcon,
  FloppyDiskIcon,
  InformationCircleIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  Children,
  cloneElement,
  isValidElement,
  type JSX,
  type MouseEvent,
  type ReactNode,
  type Ref,
  useId,
} from "react";
import { StatusDot } from "@/components/shared/status-dot";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { HeadingIdContext, useHeadingId } from "@/components/ui/heading-context";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export const ROW_DESCRIPTION = "max-w-2xl text-pretty text-muted-foreground text-xs leading-normal";

export const SETTINGS_ROW_X = "min-w-0 px-4";

const NOTES = "flex min-w-0 flex-col overflow-hidden group-last/settings-row:rounded-b-xl-inner";

type ControlWidth = "field" | "number" | "actions" | "value" | "block" | "auto";

const CONTROL_WIDTH: Record<ControlWidth, string> = {
  field: "w-full @xl/settings-row:w-72",
  number: "w-full @md/settings-row:w-36",
  actions: "w-full @xl/settings-row:w-auto",
  value: "w-full @xl/settings-row:w-auto @xl/settings-row:max-w-md",
  block: "w-full",
  auto: "col-start-2 row-start-1 flex shrink-0 items-center justify-end self-center",
};

const COMPACT_CONTROL_WIDTH: Partial<Record<ControlWidth, string>> = {
  field: "w-full @min-[25.5rem]/settings-row:w-56",
  number: "w-full @min-[17.5rem]/settings-row:w-44",
};

const COMPACT_TEXT_BASIS: Partial<Record<ControlWidth, string>> = {
  number: "basis-20",
};

export function SettingsRowTitle({
  htmlFor,
  id,
  tone = "default",
  children,
}: {
  htmlFor?: string;
  id?: string;
  tone?: "default" | "danger";
  children: ReactNode;
}): JSX.Element {
  const className = cn(
    "font-medium text-sm/5 outline-none",
    tone === "danger" ? "text-destructive-foreground" : "text-foreground",
  );
  if (htmlFor) {
    return (
      <Label
        className={cn(className, "cursor-pointer")}
        data-row-title=""
        htmlFor={htmlFor}
        id={id}
      >
        {children}
      </Label>
    );
  }
  return (
    <span className={className} data-row-title="" id={id}>
      {children}
    </span>
  );
}

function joinIds(...ids: (string | undefined)[]): string | undefined {
  const joined = ids.filter(Boolean).join(" ");
  return joined === "" ? undefined : joined;
}

interface AriaProps {
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "aria-label"?: string;
}

export function RowNote({
  tone = "info",
  role = "note",
  action,
  children,
}: {
  tone?: "info" | "warning";
  role?: "note" | "status";
  action?: ReactNode;
  children: ReactNode;
}): JSX.Element {
  return (
    <Alert
      className="rounded-none border-x-0 border-b-0 px-4"
      data-slot="row-note"
      role={role}
      size="sm"
      variant={tone}
    >
      <HugeiconsIcon
        icon={tone === "warning" ? Alert02Icon : InformationCircleIcon}
        aria-hidden="true"
      />
      <AlertDescription>{children}</AlertDescription>
      {action}
    </Alert>
  );
}

export function SettingsRow({
  title,
  description,
  htmlFor,
  status,
  tone = "default",
  control,
  controlWidth = "field",
  labelControl,
  compact = false,
  children,
  notice,
  notes,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  htmlFor?: string;
  status?: ReactNode;
  tone?: "default" | "danger";
  control?: ReactNode;
  controlWidth?: ControlWidth;
  labelControl?: boolean;
  compact?: boolean;
  children?: ReactNode;
  notice?: ReactNode;
  notes?: ReactNode;
  className?: string;
}): JSX.Element {
  const id = useId();
  const titleId = `${id}-title`;
  const hintId = description ? `${id}-hint` : undefined;
  let wired = control;
  if (isValidElement<AriaProps>(control)) {
    const own = control.props;
    const named = labelControl ?? control.type !== Button;
    wired = cloneElement(control, {
      "aria-labelledby":
        named && own["aria-label"] === undefined
          ? joinIds(own["aria-labelledby"], titleId)
          : own["aria-labelledby"],
      "aria-describedby": joinIds(own["aria-describedby"], hintId),
    });
  }
  const titleRow = (
    <div className="flex min-h-5 min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <SettingsRowTitle htmlFor={htmlFor} id={titleId} tone={tone}>
        {title}
      </SettingsRowTitle>
      {status}
    </div>
  );
  const hint = description ? (
    <p
      className={cn(ROW_DESCRIPTION, tone === "danger" && "text-destructive-foreground/80")}
      id={hintId}
    >
      {description}
    </p>
  ) : null;
  const width =
    (compact ? COMPACT_CONTROL_WIDTH[controlWidth] : undefined) ?? CONTROL_WIDTH[controlWidth];
  const slot = wired ? <div className={width}>{wired}</div> : null;
  // toArray drops null children, so an all-null list leaves no empty line.
  const hasChildren = Children.toArray(children).length > 0;

  if (controlWidth === "auto") {
    return (
      <HeadingIdContext.Provider value={titleId}>
        <div
          className={cn(
            "@container/settings-row group/settings-row grid",
            compact ? "gap-x-6 py-3" : "gap-x-8 py-4",
            slot ? "grid-cols-[minmax(0,1fr)_auto]" : "grid-cols-1",
            SETTINGS_ROW_X,
            className,
          )}
          data-slot="settings-row"
        >
          <div className="flex min-w-0 flex-col gap-1">
            {titleRow}
            {hint}
          </div>
          {slot}
          {hasChildren ? (
            <div className="col-span-full flex min-w-0 flex-col gap-1 pt-1">{children}</div>
          ) : null}
          {notice ? (
            <div className="col-span-full flex min-w-0 flex-col gap-2 pt-2">{notice}</div>
          ) : null}
          {notes ? (
            <div
              className={cn("col-span-full -mx-4", compact ? "mt-3 -mb-3" : "mt-4 -mb-4", NOTES)}
            >
              {notes}
            </div>
          ) : null}
        </div>
      </HeadingIdContext.Provider>
    );
  }

  return (
    <HeadingIdContext.Provider value={titleId}>
      <div
        className={cn(
          "@container/settings-row group/settings-row flex flex-wrap items-center justify-between gap-y-3",
          compact ? "gap-x-6 py-3" : "gap-x-8 py-4",
          SETTINGS_ROW_X,
          className,
        )}
        data-slot="settings-row"
      >
        <div
          className={cn(
            "flex min-w-0 flex-1 flex-col gap-1",
            compact ? (COMPACT_TEXT_BASIS[controlWidth] ?? "basis-40") : "basis-64",
          )}
        >
          {titleRow}
          {hint}
        </div>
        {slot}
        {hasChildren ? (
          <div className="-mt-2 flex min-w-0 basis-full flex-col gap-1">{children}</div>
        ) : null}
        {notice ? (
          <div className="-mt-1 flex min-w-0 basis-full flex-col gap-2">{notice}</div>
        ) : null}
        {notes ? (
          <div
            className={cn("-mx-4 basis-[calc(100%+2rem)]", compact ? "-mb-3" : "mt-1 -mb-4", NOTES)}
          >
            {notes}
          </div>
        ) : null}
      </div>
    </HeadingIdContext.Provider>
  );
}

export function SettingsEmptyRow({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}): JSX.Element {
  return (
    <p
      className={cn(SETTINGS_ROW_X, "py-4 text-start text-muted-foreground text-xs", className)}
      data-slot="settings-row"
    >
      {children}
    </p>
  );
}

export function SwitchField({
  checked,
  onCheckedChange,
  title,
  description,
  status,
  disabled,
  switchRef,
  children,
  notice,
  notes,
  className,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  status?: ReactNode;
  disabled?: boolean;
  switchRef?: Ref<HTMLElement>;
  children?: ReactNode;
  notice?: ReactNode;
  notes?: ReactNode;
  className?: string;
}): JSX.Element {
  const switchId = useId();
  return (
    <SettingsRow
      className={className}
      control={
        <Switch
          checked={checked}
          disabled={disabled}
          id={switchId}
          onCheckedChange={(next) => {
            onCheckedChange(next);
          }}
          ref={switchRef}
        />
      }
      controlWidth="auto"
      description={description}
      htmlFor={switchId}
      notes={notes}
      notice={notice}
      status={status}
      title={title}
    >
      {children}
    </SettingsRow>
  );
}

export function SubmitButton({
  blocked,
  busy = false,
  primary,
  icon = FloppyDiskIcon,
  type = "submit",
  onClick,
  ref,
  className,
  children,
}: {
  blocked: boolean;
  busy?: boolean;
  primary?: boolean;
  icon?: IconSvgElement | null;
  type?: "submit" | "button";
  onClick?: () => void;
  ref?: Ref<HTMLButtonElement>;
  className?: string;
  children: ReactNode;
}): JSX.Element {
  const headingId = useHeadingId();
  return (
    <Button
      aria-busy={busy || undefined}
      aria-describedby={headingId}
      aria-disabled={blocked || busy || undefined}
      className={className}
      loading={busy}
      onClick={(event: MouseEvent<HTMLButtonElement>) => {
        if (blocked || busy) {
          event.preventDefault();
          return;
        }
        onClick?.();
      }}
      ref={ref}
      size="sm"
      type={type}
      variant={(primary ?? (!blocked || busy)) ? "default" : "secondary"}
    >
      {icon ? <HugeiconsIcon icon={icon} aria-hidden="true" /> : null}
      {children}
    </Button>
  );
}

export function SaveButton({
  dirty,
  saving,
  saved = false,
  label,
  type,
  onClick,
  ref,
  className,
}: {
  dirty: boolean;
  saving: boolean;
  saved?: boolean;
  label?: string;
  type?: "submit" | "button";
  onClick?: () => void;
  ref?: Ref<HTMLButtonElement>;
  className?: string;
}): JSX.Element {
  const { t } = useT();
  const done = saved && !dirty && !saving;
  return (
    <SubmitButton
      blocked={!dirty || saving}
      busy={saving}
      className={cn(done && "aria-disabled:not-aria-busy:opacity-100", className)}
      icon={done ? null : undefined}
      onClick={onClick}
      ref={ref}
      type={type}
    >
      {done ? (
        <>
          <HugeiconsIcon icon={CheckIcon} aria-hidden="true" className="text-success-foreground" />
          {t("actions.saved")}
        </>
      ) : saving ? (
        t("actions.saving")
      ) : (
        (label ?? t("actions.save"))
      )}
    </SubmitButton>
  );
}

export function SaveFooter({
  dirty,
  saving = false,
  note,
  status,
  action,
  onSave,
  className,
}: {
  dirty: boolean;
  saving?: boolean;
  note?: ReactNode;
  status?: ReactNode;
  action?: ReactNode;
  onSave?: () => void;
  className?: string;
}): JSX.Element {
  const { t } = useT();
  const state =
    status ??
    (dirty ? (
      <span className="inline-flex items-center gap-2 text-foreground">
        <StatusDot size="sm" tone="warning" />
        {t("form.unsaved")}
      </span>
    ) : null);
  return (
    <div
      className={cn(
        "flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-2",
        className,
      )}
    >
      <div
        aria-live="polite"
        className="flex min-w-0 flex-1 flex-col gap-0.5 text-meta text-muted-foreground"
      >
        {state}
        {note ? <span>{note}</span> : null}
      </div>
      {action ?? (
        <SaveButton
          dirty={dirty}
          onClick={onSave}
          saving={saving}
          type={onSave ? "button" : "submit"}
        />
      )}
    </div>
  );
}
