import {
  type ComponentProps,
  type FormEvent,
  type JSX,
  useCallback,
  useId,
  useRef,
  useState,
} from "react";
import { ActionError } from "@/components/shared/action-error";
import { ResponsiveDialog } from "@/components/shared/responsive-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { announce } from "@/lib/announce";
import { batchAccounts } from "@/lib/api/accounts";
import type {
  AccountActionResult,
  BatchEnableDisableResponse,
  BatchTagAction,
} from "@/lib/api/types";
import { useT } from "@/lib/i18n";
import { useMaskText } from "@/lib/privacy";
import {
  editMaskedText,
  type FieldSelection,
  MAX_TAG_LENGTH,
  MAX_TAGS,
  parseTagInput,
} from "./account-metadata";
import { describeFailures } from "./account-model";
import { failedIdsIn, useAccountNames, useAccountRefs } from "./batch-bar";
import { useInvalidateAccounts } from "./use-account-actions";

export function BatchTagDialog({
  open,
  onOpenChange,
  ids,
  tagsInUse,
  onDone,
  finalFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ids: string[];
  tagsInUse: readonly string[];
  onDone: (failedIds: string[]) => void;
  finalFocus?: ComponentProps<typeof ResponsiveDialog>["finalFocus"];
}): JSX.Element {
  const { t } = useT("accounts");
  const formId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const selectionBeforeEdit = useRef<FieldSelection | null>(null);
  const fieldRef = useCallback((node: HTMLInputElement | null) => {
    inputRef.current = node;
    if (!node) return;
    const note = () => {
      selectionBeforeEdit.current = {
        start: node.selectionStart ?? node.value.length,
        end: node.selectionEnd ?? node.value.length,
      };
    };
    node.addEventListener("beforeinput", note);
    return () => {
      node.removeEventListener("beforeinput", note);
      inputRef.current = null;
    };
  }, []);
  const { t: tc } = useT();
  const invalidate = useInvalidateAccounts();
  const readRefs = useAccountRefs();
  const namesIn = useAccountNames();
  const mask = useMaskText();
  const [draft, setDraft] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState<BatchTagAction | null>(null);
  const [failure, setFailure] = useState<{
    action: BatchTagAction;
    error: unknown;
    message?: string;
  } | null>(null);
  const addRef = useRef<HTMLButtonElement | null>(null);
  const removeRef = useRef<HTMLButtonElement | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setDraft("");
      setPicked(null);
      setError(null);
      setFailure(null);
    }
  }
  const shown = picked !== null && draft === picked ? mask(picked) : draft;

  const readTag = (): string | null => {
    const parsed = parseTagInput(draft);
    let message: string | null = null;
    if (parsed.error?.kind === "tooLong") {
      message = t("metadata.tagTooLong", { tag: parsed.error.tag, length: MAX_TAG_LENGTH });
    } else if (parsed.tags.length === 0) {
      message = t("metadata.batchTagRequired");
    } else if (parsed.tags.length > 1) {
      message = t("metadata.batchOneTag");
    }
    setError(message);
    if (message) {
      inputRef.current?.focus();
      return null;
    }
    return parsed.tags[0] ?? null;
  };

  const run = async (action: BatchTagAction) => {
    if (running) return;
    const tag = readTag();
    if (tag === null) return;
    setRunning(action);
    setFailure(null);
    try {
      const accounts = await readRefs();
      const result = (await batchAccounts({
        ids: [...ids],
        action,
        tag,
      })) as BatchEnableDisableResponse;
      const results: AccountActionResult[] = (result.results ?? []).map((row) =>
        row.status === "tag_limit"
          ? { ...row, error: t("metadata.tagLimit", { max: MAX_TAGS }) }
          : row,
      );
      const title = t(
        action === "addTag" ? "metadata.batchAddResult" : "metadata.batchRemoveResult",
        { count: result.count ?? 0 },
      );
      const details = describeFailures(results, namesIn(accounts), t);
      const message = details ? tc("text.joinSentences", { first: title, second: details }) : title;
      const again = (result.failed ?? 0) > 0 ? failedIdsIn(result.results, accounts) : [];
      if (again.length > 0) {
        setFailure({ action, error: null, message });
        onDone(again);
      } else {
        announce(message);
        setDraft("");
        setPicked(null);
        onDone([]);
      }
    } catch (failed) {
      setFailure({ action, error: failed });
    } finally {
      setRunning(null);
      await invalidate();
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void run("addTag");
  };

  return (
    <ResponsiveDialog
      description={t("metadata.batchTagsDescription")}
      dismissible={running === null}
      finalFocus={finalFocus}
      footer={
        <>
          <Button
            disabled={running === "addTag"}
            loading={running === "removeTag"}
            onClick={() => void run("removeTag")}
            ref={removeRef}
            variant="secondary"
          >
            {t("metadata.batchRemove")}
          </Button>
          <Button
            disabled={running === "removeTag"}
            form={formId}
            loading={running === "addTag"}
            ref={addRef}
            type="submit"
          >
            {t("metadata.batchAdd")}
          </Button>
        </>
      }
      initialFocus={inputRef}
      onOpenChange={onOpenChange}
      open={open}
      size="md"
      title={t("metadata.batchTagsTitle", { count: ids.length })}
    >
      <form className="flex flex-col gap-4" id={formId} noValidate onSubmit={onSubmit}>
        <Field invalid={error !== null}>
          <FieldLabel>{t("metadata.batchTagInput")}</FieldLabel>
          <Input
            autoComplete="off"
            onChange={(event) => {
              const next = event.target.value;
              setDraft(
                shown === draft
                  ? next
                  : editMaskedText(draft, shown, next, selectionBeforeEdit.current),
              );
              selectionBeforeEdit.current = null;
              setPicked(null);
              if (error) setError(null);
              setFailure(null);
            }}
            ref={fieldRef}
            spellCheck={false}
            value={shown}
          />
          {error ? <FieldError match>{error}</FieldError> : null}
        </Field>
        {tagsInUse.length > 0 ? (
          <fieldset>
            <legend className="mb-2 text-muted-foreground text-xs">
              {t("metadata.batchExisting")}
            </legend>
            <div className="flex flex-wrap gap-1.5">
              {tagsInUse.map((tag) => (
                <Badge
                  key={tag}
                  render={
                    <button
                      onClick={() => {
                        setDraft(tag);
                        setPicked(tag);
                        setError(null);
                        setFailure(null);
                        inputRef.current?.focus();
                      }}
                      type="button"
                    />
                  }
                  size="sm"
                  tone="neutral"
                >
                  <span className="max-w-24 truncate">{mask(tag)}</span>
                </Badge>
              ))}
            </div>
          </fieldset>
        ) : null}
        {failure ? (
          <ActionError
            error={failure.error}
            message={failure.message}
            onDismiss={() => {
              (failure.action === "addTag" ? addRef : removeRef).current?.focus();
              setFailure(null);
            }}
            onRetry={() => {
              (failure.action === "addTag" ? addRef : removeRef).current?.focus();
              void run(failure.action);
            }}
          />
        ) : null}
      </form>
    </ResponsiveDialog>
  );
}
