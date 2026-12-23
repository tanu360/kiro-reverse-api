import { Cancel01Icon, PencilEdit01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  type JSX,
  type ReactNode,
  type SubmitEvent,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from "react";
import { CopyButton } from "@/components/shared/copy-button";
import { SETTINGS_ROW_X } from "@/components/shared/settings-rows";
import { TruncatedText } from "@/components/shared/truncated-text";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { EMPTY } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function PropertyList({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <dl className={cn("min-w-0 divide-y divide-border-subtle text-sm", className)}>{children}</dl>
  );
}

interface PropertyRowProps {
  label: string;
  labelId?: string;
  value: ReactNode;
  mono?: boolean;
  copy?: boolean | string;
  action?: ReactNode;
}

function copyText(value: ReactNode, copy: boolean | string | undefined): string | null {
  if (typeof copy === "string") return copy;
  if (copy && (typeof value === "string" || typeof value === "number") && value !== "") {
    return String(value);
  }
  return null;
}

function Value({ value, mono }: { value: ReactNode; mono: boolean }): ReactNode {
  if (value === "" || value === EMPTY || value === null || value === undefined) {
    return <span className="text-muted-foreground">{EMPTY}</span>;
  }
  if (typeof value === "string" || typeof value === "number") {
    return (
      <TruncatedText className={cn("tabular-nums", mono && "font-mono text-meta")}>
        {String(value)}
      </TruncatedText>
    );
  }
  return <span className="min-w-0 truncate tabular-nums">{value}</span>;
}

export function PropertyRow({
  label,
  labelId,
  value,
  mono = false,
  copy,
  action,
}: PropertyRowProps): JSX.Element {
  const { t } = useT();
  const copyValue = copyText(value, copy);
  return (
    <div className={cn(SETTINGS_ROW_X, "flex min-h-12 items-center gap-4 py-2")}>
      <dt className="max-w-1/2 shrink-0 text-muted-foreground" id={labelId}>
        {label}
      </dt>
      <dd className="flex min-w-0 flex-1 items-center justify-end gap-1 text-end">
        <Value mono={mono} value={value} />
        {copyValue !== null ? (
          <CopyButton
            className="shrink-0"
            label={t("actions.copyValue", { label })}
            size="icon-xs"
            value={copyValue}
          />
        ) : null}
        {action ? <span className="-me-1.5 ms-1 flex shrink-0">{action}</span> : null}
      </dd>
    </div>
  );
}

export function InlineEditList({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}): JSX.Element {
  return <dl className={cn("flex min-w-0 flex-col px-2 py-1.5 text-sm", className)}>{children}</dl>;
}

const ROW_GRID =
  "grid grid-cols-1 gap-x-4 rounded-lg px-2 sm:grid-cols-[minmax(0,8.5rem)_minmax(0,1fr)]";
const ROW_LABEL = "text-muted-foreground max-sm:text-meta";

interface InlineEditRowProps {
  label: string;
  value: ReactNode;
  placeholder?: string;
  mono?: boolean;
  multiline?: boolean;
  wide?: boolean;
  editing: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onSubmit: () => void;
  saving: boolean;
  children: ReactNode;
  notice?: ReactNode;
}

export function InlineEditRow({
  label,
  value,
  placeholder,
  mono = false,
  multiline = false,
  wide = false,
  editing,
  onEdit,
  onCancel,
  onSubmit,
  saving,
  children,
  notice,
}: InlineEditRowProps): JSX.Element {
  const { t } = useT();
  const labelId = useId();
  const editId = useId();
  const formRef = useRef<HTMLFormElement | null>(null);
  const editRef = useRef<HTMLButtonElement | null>(null);
  const valueRef = useRef<HTMLSpanElement | null>(null);
  const [fullValueOpen, setFullValueOpen] = useState(false);
  const wasEditing = useRef(editing);

  useEffect(() => {
    if (editing && !wasEditing.current) {
      const field = formRef.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(
        "input:not([type=hidden]), textarea",
      );
      if (field) {
        field.focus();
        const end = field.value.length;
        field.setSelectionRange(end, end);
      }
    } else if (!editing && wasEditing.current) {
      const active = document.activeElement;
      if (active === null || active === document.body) editRef.current?.focus();
    }
    wasEditing.current = editing;
  }, [editing]);

  const cancel = useEffectEvent(onCancel);
  useEffect(() => {
    const form = formRef.current;
    if (!editing || !form) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      // Stop Escape here so the surrounding sheet or dialog stays open.
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    form.addEventListener("keydown", onKeyDown);
    return () => {
      form.removeEventListener("keydown", onKeyDown);
    };
  }, [editing]);

  if (editing) {
    const submit = (event: SubmitEvent) => {
      event.preventDefault();
      if (!saving) onSubmit();
    };
    return (
      <div
        className={cn(ROW_GRID, "items-start gap-y-1.5 py-1", wide && "sm:grid-cols-1")}
        data-slot="inline-edit-row"
        data-editing=""
      >
        <dt className={cn(ROW_LABEL, !wide && "sm:pt-2")} id={labelId}>
          {label}
        </dt>
        <dd className="min-w-0">
          <form
            className={cn("flex items-start gap-1", wide && "max-sm:flex-wrap")}
            noValidate
            onSubmit={submit}
            ref={formRef}
          >
            <div className={cn("min-w-0 flex-1", wide && "max-sm:basis-full")}>{children}</div>
            <div className={cn("flex shrink-0 gap-1", wide && "max-sm:ms-auto")}>
              <RowIconButton label={t("actions.save")} loading={saving} type="submit">
                <HugeiconsIcon icon={Tick02Icon} aria-hidden="true" />
              </RowIconButton>
              <RowIconButton label={t("actions.cancel")} onClick={onCancel}>
                <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
              </RowIconButton>
            </div>
          </form>
        </dd>
        {notice ? <dd className="col-span-full min-w-0">{notice}</dd> : null}
      </div>
    );
  }

  const empty = value === "" || value === null || value === undefined;
  return (
    <div
      className={cn(
        ROW_GRID,
        "group/row relative min-h-9 gap-y-0.5 transition-colors hover:bg-accent has-focus-visible:bg-accent max-sm:py-2 sm:pointer-coarse:min-h-10",
        multiline ? "items-start sm:py-2" : "items-center",
      )}
      data-slot="inline-edit-row"
    >
      <dt className={ROW_LABEL} id={labelId}>
        {label}
      </dt>
      <dd className={cn("flex min-w-0 gap-2", multiline ? "items-start" : "items-center")}>
        <span
          className={cn(
            "min-w-0 flex-1 tabular-nums",
            multiline ? "line-clamp-6 whitespace-pre-line wrap-break-word" : "truncate",
            empty ? "text-muted-foreground" : mono && "font-mono",
          )}
          ref={valueRef}
        >
          {empty ? (placeholder ?? EMPTY) : value}
        </span>
        <Tooltip
          onOpenChange={(next) => {
            const element = valueRef.current;
            const cut =
              element !== null &&
              (element.scrollWidth > element.clientWidth ||
                element.scrollHeight > element.clientHeight);
            setFullValueOpen(next && !empty && cut);
          }}
          open={fullValueOpen}
        >
          <TooltipTrigger
            render={
              <button
                aria-labelledby={`${editId} ${labelId}`}
                className="flex size-6 shrink-0 cursor-pointer items-center justify-center text-muted-foreground opacity-0 transition-opacity after:absolute after:inset-0 after:rounded-lg focus-visible:opacity-100 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset group-hover/row:opacity-100 pointer-coarse:opacity-100"
                onClick={onEdit}
                ref={editRef}
                type="button"
              />
            }
          >
            <HugeiconsIcon className="size-4" icon={PencilEdit01Icon} aria-hidden="true" />
            <span className="sr-only" id={editId}>
              {t("actions.edit")}
            </span>
          </TooltipTrigger>
          <TooltipPopup
            className={cn("max-w-sm wrap-break-word", multiline && "whitespace-pre-line")}
          >
            {value}
          </TooltipPopup>
        </Tooltip>
      </dd>
    </div>
  );
}

function RowIconButton({
  label,
  children,
  ...props
}: {
  label: string;
  children: ReactNode;
  loading?: boolean;
  onClick?: () => void;
  type?: "button" | "submit";
}): JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Button aria-label={label} size="icon" type="button" variant="quiet" {...props} />}
      >
        {children}
      </TooltipTrigger>
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  );
}
