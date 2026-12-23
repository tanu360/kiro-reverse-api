import {
  Alert02Icon,
  CheckIcon,
  FloppyDiskIcon,
  InformationCircleIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type UseQueryResult, useMutation } from "@tanstack/react-query";
import {
  cloneElement,
  createContext,
  type FormEvent,
  type JSX,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefObject,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { ActionError } from "@/components/shared/action-error";
import { ErrorState } from "@/components/shared/error-state";
import { InfoHint } from "@/components/shared/info-hint";
import { type SectionCardProps, SettingsFrame } from "@/components/shared/section-card";
import {
  SETTINGS_ROW_X,
  SaveButton as SharedSaveButton,
  SaveFooter as SharedSaveFooter,
} from "@/components/shared/settings-rows";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldError } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { useSavedFlash } from "@/hooks/use-saved-flash";
import { announce } from "@/lib/announce";
import { errorMessage } from "@/lib/api/server-errors";
import { fillNodes, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useReportDirty } from "../lib/unsaved";
import { SETTINGS_SECTIONS } from "./sections";

const SectionIdContext = createContext<string | undefined>(undefined);

export interface SaveFeedback {
  saving: boolean;
  saved: boolean;
  error: unknown;
  dismiss: () => void;
}

export function useSectionSave<V>(
  save: (variables: V) => Promise<unknown>,
  handlers: {
    onSaved: (variables: V) => void;
    onFailed?: (error: unknown, variables: V) => unknown;
  },
): { save: (variables: V) => void; saving: boolean; feedback: SaveFeedback } {
  const { t } = useT("settings");
  const savedFlash = useSavedFlash();
  const [shownAtField, setShownAtField] = useState(false);
  const mutation = useMutation({
    mutationFn: save,
    onMutate: () => {
      setShownAtField(false);
      savedFlash.clear();
    },
    onSuccess: (_data, variables) => {
      handlers.onSaved(variables);
      savedFlash.flash();
      announce(t("common:form.saved"));
    },
    onError: (error, variables) => {
      if (handlers.onFailed?.(error, variables) !== true) return;
      setShownAtField(true);
      announce(errorMessage(error, t), { assertive: true });
    },
  });
  const failed = mutation.isError && !shownAtField;
  return {
    save: mutation.mutate,
    saving: mutation.isPending,
    feedback: {
      saving: mutation.isPending,
      saved: savedFlash.saved,
      error: failed ? mutation.error : null,
      dismiss: mutation.reset,
    },
  };
}

const ROW_CONTROLS = [
  '[role="switch"]',
  '[role="combobox"]',
  '[role="radio"][aria-checked="true"]',
  'input:not([type="hidden"])',
  "button",
];

export function focusRowControl(row: HTMLElement | null | undefined): void {
  if (!row) return;
  for (const selector of ROW_CONTROLS) {
    for (const control of row.querySelectorAll<HTMLElement>(selector)) {
      if (control.closest('[data-slot="action-error"], [data-slot="info-hint"]')) continue;
      control.focus();
      if (control.ownerDocument.activeElement === control) return;
    }
  }
}

export function RowActionError({
  error,
  onRetry,
  onDismiss,
  focusTarget,
}: {
  error: unknown;
  onRetry: () => void;
  onDismiss: () => void;
  focusTarget?: RefObject<HTMLElement | null>;
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const row = () => ref.current?.closest<HTMLElement>('[data-slot="settings-row"]');
  const refocus = () => {
    if (focusTarget?.current) focusTarget.current.focus();
    else focusRowControl(row());
  };
  return (
    <div className="min-w-0" ref={ref}>
      <ActionError
        error={error}
        onDismiss={() => {
          refocus();
          onDismiss();
        }}
        onRetry={() => {
          refocus();
          onRetry();
          if (!focusTarget) {
            const element = row();
            setTimeout(() => focusRowControl(element), 0);
          }
        }}
      />
    </div>
  );
}

export function FooterSaveError({
  error,
  saveRef,
  onDismiss,
}: {
  error: unknown;
  saveRef: RefObject<HTMLButtonElement | null>;
  onDismiss: () => void;
}): JSX.Element {
  return (
    <ActionError
      error={error}
      onDismiss={() => {
        saveRef.current?.focus();
        onDismiss();
      }}
      onRetry={() => {
        saveRef.current?.focus();
        saveRef.current?.click();
      }}
    />
  );
}

const SAVED_CLOSE_MS = 700;

export function useSavedThenClose(close: () => void): {
  saved: boolean;
  done: () => void;
  reset: () => void;
} {
  const [saved, setSaved] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  return {
    saved,
    done: () => {
      if (timer.current) clearTimeout(timer.current);
      setSaved(true);
      timer.current = setTimeout(() => {
        timer.current = null;
        closeRef.current();
      }, SAVED_CLOSE_MS);
    },
    reset: () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      setSaved(false);
    },
  };
}

export function DialogSaveButton({
  saving,
  saved,
  ref,
}: {
  saving: boolean;
  saved: boolean;
  ref?: Ref<HTMLButtonElement>;
}): JSX.Element {
  const { t } = useT();
  return (
    <Button
      aria-disabled={saved || undefined}
      className={cn(saved && "aria-disabled:not-aria-busy:opacity-100")}
      loading={saving}
      loadingText={t("actions.saving")}
      ref={ref}
      type="submit"
    >
      <HugeiconsIcon icon={saved ? CheckIcon : FloppyDiskIcon} aria-hidden="true" />
      {saved ? t("actions.saved") : t("actions.save")}
    </Button>
  );
}

export function EnvBadge({ name }: { name: string }): JSX.Element {
  const { t } = useT("settings");
  return (
    <Badge size="sm" tone="info" variant="soft">
      <HugeiconsIcon icon={InformationCircleIcon} aria-hidden="true" />
      {t("envBadge", { name })}
    </Badge>
  );
}

export function Hint({ children, more }: { children: ReactNode; more?: ReactNode }): JSX.Element {
  const { t } = useT("settings");
  if (!more) return <>{children}</>;
  return (
    <>
      {fillNodes(t("common:text.joinSentences"), {
        first: children,
        second: (
          <InfoHint hint={more} variant="link">
            {t("learnMore")}
          </InfoHint>
        ),
      })}
    </>
  );
}

function SaveButton({
  dirty,
  saving,
  saved,
  ref,
}: {
  dirty: boolean;
  saving: boolean;
  saved: boolean;
  ref: Ref<HTMLButtonElement>;
}): JSX.Element {
  useReportDirty(useContext(SectionIdContext), dirty);
  return <SharedSaveButton dirty={dirty} ref={ref} saved={saved} saving={saving} />;
}

export function SaveFooter({
  dirty,
  feedback,
  serverChanged = false,
  onReload,
  note,
}: {
  dirty: boolean;
  feedback: SaveFeedback;
  serverChanged?: boolean;
  onReload: () => void;
  note?: ReactNode;
}): JSX.Element {
  const saveRef = useRef<HTMLButtonElement>(null);
  const failed = dirty && feedback.error != null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the draft turns clean.
  useEffect(() => {
    if (!dirty && feedback.error != null) feedback.dismiss();
  }, [dirty]);
  return (
    <>
      {failed ? (
        <FooterSaveError error={feedback.error} onDismiss={feedback.dismiss} saveRef={saveRef} />
      ) : null}
      <SharedSaveFooter
        action={
          <SaveButton dirty={dirty} ref={saveRef} saved={feedback.saved} saving={feedback.saving} />
        }
        dirty={dirty}
        note={note}
        status={serverChanged ? <ServerChangedNotice onReload={onReload} /> : undefined}
      />
    </>
  );
}

function ServerChangedNotice({ onReload }: { onReload: () => void }): JSX.Element {
  const { t } = useT("settings");
  return (
    <Alert role="status" size="sm" variant="warning">
      <HugeiconsIcon icon={Alert02Icon} aria-hidden="true" />
      <AlertDescription>{t("serverChanged")}</AlertDescription>
      <AlertAction>
        <Button onClick={onReload} variant="link-inline">
          {t("reload")}
        </Button>
      </AlertAction>
    </Alert>
  );
}

export function SettingsGroup({
  id,
  ...props
}: Omit<SectionCardProps, "icon" | "tone" | "id"> & {
  id: string;
  badge?: ReactNode;
}): JSX.Element {
  const section = SETTINGS_SECTIONS.find((item) => item.id === id);
  return <SettingsFrame className="max-xl:scroll-mt-30" icon={section?.icon} id={id} {...props} />;
}

function focusFirstInvalidField(form: HTMLFormElement): void {
  const field = form.querySelector<HTMLElement>('[aria-invalid="true"]');
  if (!field || field.contains(document.activeElement)) return;
  field.focus({ preventScroll: true });
  field.scrollIntoView?.({ block: "center" });
}

export function SettingsSection({
  id,
  title,
  badge,
  hint,
  learnMore,
  actions,
  footer,
  onSubmit,
  children,
}: {
  id: string;
  title: string;
  badge?: ReactNode;
  hint?: ReactNode;
  learnMore?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  onSubmit?: () => void;
  children: ReactNode;
}): JSX.Element {
  return (
    <SectionIdContext.Provider value={id}>
      <form
        noValidate
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          const form = event.currentTarget;
          onSubmit?.();
          // Deferred so the field is marked invalid before it is focused and scrolled to.
          window.setTimeout(() => focusFirstInvalidField(form), 0);
        }}
      >
        <SettingsGroup
          actions={actions}
          badge={badge}
          description={hint || learnMore ? <Hint more={learnMore}>{hint}</Hint> : undefined}
          footer={footer}
          id={id}
          title={title}
        >
          {children}
        </SettingsGroup>
      </form>
    </SectionIdContext.Provider>
  );
}

export function SectionQuery<T>({
  id,
  title,
  query,
  shared = false,
  children,
}: {
  id: string;
  title: string;
  query: UseQueryResult<T>;
  shared?: boolean;
  children: (data: T) => ReactNode;
}): JSX.Element {
  const { t } = useT("settings");
  if (query.isPending) {
    return (
      <SettingsGroup id={id} title={title}>
        {/* Settings search waits for data-section-loading to disappear before landing. */}
        <div
          aria-hidden="true"
          className={cn(SETTINGS_ROW_X, "flex flex-col gap-2 py-4")}
          data-section-loading=""
        >
          <Skeleton className="h-4 w-11/12" />
          <Skeleton className="h-4 w-3/5" />
          <Skeleton className="mt-1 h-6 w-2/5" />
        </div>
      </SettingsGroup>
    );
  }
  if (query.data === undefined) {
    if (shared) return <div hidden id={id} />;
    return (
      <SettingsGroup id={id} title={title}>
        <ErrorState
          compact
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
          title={t("loadSectionFailed")}
        />
      </SettingsGroup>
    );
  }
  return <>{children(query.data)}</>;
}

interface AriaProps {
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
}

function joinIds(...ids: (string | undefined)[]): string | undefined {
  const joined = ids.filter(Boolean).join(" ");
  return joined === "" ? undefined : joined;
}

export function FieldControl({
  error,
  children,
  "aria-labelledby": labelledBy,
  "aria-describedby": describedBy,
}: AriaProps & {
  error: string | null;
  children: ReactElement<AriaProps>;
}): JSX.Element {
  return (
    <Field className="w-full items-stretch gap-1.5" invalid={error !== null}>
      {cloneElement(children, {
        "aria-labelledby": joinIds(children.props["aria-labelledby"], labelledBy),
        "aria-describedby": joinIds(children.props["aria-describedby"], describedBy),
      })}
      {error === null ? null : <FieldError match>{error}</FieldError>}
    </Field>
  );
}

export function RowAction({
  children,
  "aria-describedby": describedBy,
}: AriaProps & {
  children: ReactElement<AriaProps>;
}): JSX.Element {
  return (
    <div className="flex @xl/settings-row:justify-end">
      {cloneElement(children, {
        "aria-describedby": joinIds(children.props["aria-describedby"], describedBy),
      })}
    </div>
  );
}

export { fillNodes } from "@/lib/i18n";
