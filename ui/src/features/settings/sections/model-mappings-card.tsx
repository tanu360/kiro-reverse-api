import {
  type Announcements,
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  type UniqueIdentifier,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ArrowDown02Icon,
  ArrowRight02Icon,
  ArrowUp02Icon,
  Delete02Icon,
  EllipsisVerticalIcon,
  GripVerticalIcon,
  PencilEdit01Icon,
  PlusSignIcon,
  Search01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type JSX, memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ModelLogo } from "@/components/shared/model-logo";
import { SETTINGS_ROW_X, SettingsEmptyRow } from "@/components/shared/settings-rows";
import { TruncatedText } from "@/components/shared/truncated-text";
import { Badge } from "@/components/ui/badge";
import { Button, ICON_BUTTON_PULL } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { useLatest } from "@/hooks/use-latest";
import { usePrefersReducedMotion } from "@/hooks/use-prefers-reduced-motion";
import { isApiError } from "@/lib/api/errors";
import { queryKeys } from "@/lib/api/query-keys";
import { errorMessage } from "@/lib/api/server-errors";
import { modelMappingsQuery, updateModelMappings } from "@/lib/api/settings";
import type { ModelMappingRule, ModelMappingsResponse } from "@/lib/api/types";
import { useT } from "@/lib/i18n";
import { noSpaces } from "@/lib/input-filters";
import { cn } from "@/lib/utils";
import { useDraft } from "../lib/dirty";
import {
  localRowForServerIndex,
  type MappingRow,
  moveRow,
  newRowId,
  prepareMappings,
  rowsFromRules,
  sameMappings,
} from "../lib/model-mappings";
import { SECTION_ID } from "./sections";
import { SaveFooter, SectionQuery, SettingsSection, useSectionSave } from "./settings-section";

const FILTER_FROM = 8;

const LIST_COLUMNS =
  "grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 sm:grid-cols-[auto_auto_minmax(0,1fr)_auto_minmax(0,1fr)_auto]";
const ROW_GRID = "col-span-full grid grid-cols-subgrid items-center px-4";

// Stable options: dnd-kit memoises sensors on them, else every row re-renders.
const POINTER_OPTIONS = { activationConstraint: { distance: 4 } };
const KEYBOARD_OPTIONS = { coordinateGetter: sortableKeyboardCoordinates };

interface EditorState {
  open: boolean;
  rowId: string | null;
  key: string;
  value: string;
  session: number;
}

interface SaveRequest {
  mappings: ModelMappingRule[];
  rowIndexes: number[];
  rows: readonly MappingRow[];
}

export function ModelMappingsCard(): JSX.Element {
  const { t } = useT("settings");
  const query = useQuery(modelMappingsQuery());
  return (
    <SectionQuery id={SECTION_ID.modelMappings} query={query} title={t("modelMappings")}>
      {(data) => <ModelMappingsForm data={data} />}
    </SectionQuery>
  );
}

function ModelMappingsForm({ data }: { data: ModelMappingsResponse }): JSX.Element {
  const { t } = useT("settings");
  const queryClient = useQueryClient();
  const [server, setServer] = useState(() => ({
    mappings: data.mappings,
    rows: rowsFromRules(data.mappings),
  }));
  const draft = useDraft<readonly MappingRow[]>(server.rows, sameMappings);
  const rows = draft.value;
  if (data.mappings !== server.mappings) {
    setServer({ mappings: data.mappings, rows: rowsFromRules(data.mappings, rows) });
  }
  const [filter, setFilter] = useState("");
  const needle = filter.trim().toLowerCase();
  const shown = useMemo(
    () =>
      rows
        .map((row, index) => ({ row, index }))
        .filter(
          ({ row }) =>
            !needle ||
            row.key.toLowerCase().includes(needle) ||
            row.value.toLowerCase().includes(needle),
        ),
    [rows, needle],
  );
  const [errorRowId, setErrorRowId] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);

  const menuButtons = useRef(new Map<string, HTMLElement>());
  const addButton = useRef<HTMLButtonElement>(null);
  const filterInput = useRef<HTMLInputElement>(null);
  const [pendingFocus, setPendingFocus] = useState<{ rowId: string | null }>();
  useLayoutEffect(() => {
    if (!pendingFocus) return;
    if (pendingFocus.rowId === null) (filterInput.current ?? addButton.current)?.focus();
    else menuButtons.current.get(pendingFocus.rowId)?.focus();
  }, [pendingFocus]);

  const register = useCallback((rowId: string, element: HTMLElement | null) => {
    if (element) menuButtons.current.set(rowId, element);
    else menuButtons.current.delete(rowId);
  }, []);

  const clearError = () => {
    setErrorRowId(null);
    setServerError(null);
  };

  const { save, feedback } = useSectionSave(
    ({ mappings }: SaveRequest) => updateModelMappings({ mappings }),
    {
      onSaved: ({ mappings, rowIndexes, rows: sentFrom }) => {
        draft.commit(mappings.map((rule, i) => ({ id: sentFrom[rowIndexes[i]].id, ...rule })));
        queryClient.setQueryData<ModelMappingsResponse>(
          queryKeys.settings.modelMappings(),
          (old) => (old ? { ...old, mappings } : old),
        );
        void queryClient.invalidateQueries({ queryKey: queryKeys.settings.modelMappings() });
      },
      onFailed: (error, { rowIndexes, rows: sentFrom }) => {
        if (!isApiError(error) || error.status !== 400) return;
        const local = localRowForServerIndex(rowIndexes, error.index);
        if (local === null) return;
        const row = sentFrom[local];
        setErrorRowId(row.id);
        setServerError(errorMessage(error, t));
        setFilter("");
        setPendingFocus({ rowId: row.id });
        return true;
      },
    },
  );

  const onSubmit = () => {
    clearError();
    const { mappings, rowIndexes } = prepareMappings(rows);
    save({ mappings, rowIndexes, rows });
  };

  const removeRow = (rowId: string) => {
    if (rowId === errorRowId) clearError();
    const index = shown.findIndex(({ row }) => row.id === rowId);
    const neighbour = shown.at(index + 1) ?? (index > 0 ? shown[index - 1] : undefined);
    draft.set((prev) => prev.filter((row) => row.id !== rowId));
    setPendingFocus({ rowId: neighbour?.row.id ?? null });
  };

  const move = (from: number, to: number) => {
    draft.set((prev) => moveRow(prev, from, to));
  };

  const [editor, setEditor] = useState<EditorState>({
    open: false,
    rowId: null,
    key: "",
    value: "",
    session: 0,
  });
  const openEditor = (row: MappingRow | null) => {
    setEditor((prev) => ({
      open: true,
      rowId: row?.id ?? null,
      key: row?.key ?? "",
      value: row?.value ?? "",
      session: prev.session + 1,
    }));
  };
  const applyEditor = (key: string, value: string) => {
    const { rowId } = editor;
    if (rowId === null) {
      draft.set((prev) => [{ id: newRowId(), key, value }, ...prev]);
    } else {
      if (rowId === errorRowId) clearError();
      draft.set((prev) => prev.map((row) => (row.id === rowId ? { ...row, key, value } : row)));
    }
    setEditor((prev) => ({ ...prev, open: false }));
  };

  const sortableIds = useMemo(() => rows.map((row) => row.id), [rows]);

  const reload = () => {
    clearError();
    draft.reload();
  };

  const sensors = useSensors(
    useSensor(PointerSensor, POINTER_OPTIONS),
    useSensor(KeyboardSensor, KEYBOARD_OPTIONS),
  );

  const latest = useLatest({ removeRow, openEditor, move });
  const onRowDelete = useCallback(
    (rowId: string) => {
      latest.current.removeRow(rowId);
    },
    [latest],
  );
  const onRowEdit = useCallback(
    (row: MappingRow) => {
      latest.current.openEditor(row);
    },
    [latest],
  );
  const onRowMove = useCallback(
    (from: number, to: number) => {
      latest.current.move(from, to);
    },
    [latest],
  );

  const position = (id: UniqueIdentifier | undefined) =>
    id === undefined ? 0 : rows.findIndex((row) => row.id === id) + 1;
  const announcements: Announcements = {
    onDragStart: ({ active }) => t("modelMappings.dragStart", { from: position(active.id) }),
    onDragOver: ({ active, over }) =>
      over
        ? t("modelMappings.dragOver", { from: position(active.id), to: position(over.id) })
        : undefined,
    onDragEnd: ({ active, over }) =>
      over
        ? t("modelMappings.dragEnd", { from: position(active.id), to: position(over.id) })
        : t("modelMappings.dragCancel", { from: position(active.id) }),
    onDragCancel: ({ active }) => t("modelMappings.dragCancel", { from: position(active.id) }),
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    move(position(active.id) - 1, position(over.id) - 1);
  };

  return (
    <SettingsSection
      actions={
        <Button
          onClick={() => {
            openEditor(null);
          }}
          ref={addButton}
          size="sm"
          variant="secondary"
        >
          <HugeiconsIcon icon={PlusSignIcon} aria-hidden="true" />
          {t("modelMappings.add")}
        </Button>
      }
      badge={
        <Badge size="sm" tone="neutral">
          {rows.length}
        </Badge>
      }
      footer={
        <SaveFooter
          dirty={draft.dirty}
          onReload={reload}
          feedback={feedback}
          serverChanged={draft.serverChanged}
        />
      }
      hint={t("modelMappingsHint")}
      id={SECTION_ID.modelMappings}
      onSubmit={onSubmit}
      title={t("modelMappings")}
    >
      {rows.length > FILTER_FROM ? (
        <div className={cn(SETTINGS_ROW_X, "py-3")}>
          <InputGroup className="sm:max-w-xs">
            <InputGroupAddon>
              <HugeiconsIcon icon={Search01Icon} aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              aria-label={t("modelMappings.filter")}
              onChange={(event) => {
                setFilter(event.target.value);
              }}
              placeholder={t("modelMappings.filter")}
              ref={filterInput}
              spellCheck={false}
              type="search"
              value={filter}
            />
          </InputGroup>
        </div>
      ) : null}

      {rows.length === 0 ? (
        <SettingsEmptyRow>{t("modelMappings.noRules")}</SettingsEmptyRow>
      ) : shown.length === 0 ? (
        <SettingsEmptyRow>
          {t("modelMappings.noMatches", { filter: filter.trim() })}
        </SettingsEmptyRow>
      ) : (
        <div className={cn(LIST_COLUMNS, "pt-2")}>
          <div
            aria-hidden="true"
            className={cn(
              ROW_GRID,
              "hidden pb-1 text-meta text-muted-foreground tabular-nums sm:grid",
            )}
          >
            <span />
            <span className="text-end">#</span>
            <span>{t("modelMappings.match")}</span>
            <span />
            <span>{t("modelMappings.target")}</span>
            <span />
          </div>
          <DndContext
            accessibility={{
              announcements,
              screenReaderInstructions: { draggable: t("modelMappings.dragInstructions") },
            }}
            collisionDetection={closestCenter}
            onDragEnd={onDragEnd}
            sensors={sensors}
          >
            <SortableContext items={sortableIds} strategy={verticalListSortingStrategy}>
              <ol className="col-span-full grid grid-cols-subgrid [&>li+li]:border-border-subtle [&>li+li]:border-t">
                {shown.map(({ row, index }) => (
                  <MappingRowItem
                    count={rows.length}
                    error={row.id === errorRowId ? (serverError ?? "") : null}
                    filtering={needle !== ""}
                    index={index}
                    key={row.id}
                    onDelete={onRowDelete}
                    onEdit={onRowEdit}
                    onMove={onRowMove}
                    register={register}
                    row={row}
                  />
                ))}
              </ol>
            </SortableContext>
          </DndContext>
        </div>
      )}

      <Dialog
        onOpenChange={(open) => {
          if (!open) setEditor((prev) => ({ ...prev, open: false }));
        }}
        open={editor.open}
      >
        <MappingEditor
          initialKey={editor.key}
          initialValue={editor.value}
          isNew={editor.rowId === null}
          key={editor.session}
          onApply={applyEditor}
        />
      </Dialog>
    </SettingsSection>
  );
}

const MappingRowItem = memo(function MappingRowItem({
  row,
  index,
  count,
  error,
  filtering,
  onEdit,
  onMove,
  onDelete,
  register,
}: {
  row: MappingRow;
  index: number;
  count: number;
  error: string | null;
  filtering: boolean;
  onEdit: (row: MappingRow) => void;
  onMove: (from: number, to: number) => void;
  onDelete: (rowId: string) => void;
  register: (rowId: string, element: HTMLElement | null) => void;
}): JSX.Element {
  const { t } = useT("settings");
  const rowId = row.id;
  const menuRef = useCallback(
    (element: HTMLElement | null) => {
      register(rowId, element);
    },
    [register, rowId],
  );
  const reduceMotion = usePrefersReducedMotion();
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: row.id,
    disabled: filtering,
    attributes: { roleDescription: t("modelMappings.roleDescription") },
    // dnd-kit's inline transition beats stylesheets, so drop it here for reduced motion.
    transition: reduceMotion ? null : undefined,
  });
  const n = index + 1;

  return (
    <li
      aria-label={t("modelMappings.rowLabel", { n })}
      className={cn(
        ROW_GRID,
        "relative py-1",
        isDragging && "z-10 rounded-lg bg-background shadow-xs outline-1 outline-border",
        error !== null && "bg-error-surface",
      )}
      data-error={error !== null || undefined}
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      {filtering ? (
        <span
          aria-hidden="true"
          className={cn(
            "size-7 sm:size-8 sm:pointer-coarse:size-9",
            ICON_BUTTON_PULL["icon-sm"].start,
          )}
        />
      ) : (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                aria-description={t("modelMappings.rowLabel", { n })}
                aria-label={t("modelMappings.drag")}
                className={cn(
                  "cursor-grab touch-none active:cursor-grabbing",
                  ICON_BUTTON_PULL["icon-sm"].start,
                )}
                ref={setActivatorNodeRef}
                size="icon-sm"
                variant="quiet"
                {...attributes}
                {...listeners}
              />
            }
          >
            <HugeiconsIcon icon={GripVerticalIcon} aria-hidden="true" />
          </TooltipTrigger>
          <TooltipPopup>{t("modelMappings.drag")}</TooltipPopup>
        </Tooltip>
      )}
      <span className="hidden text-end text-meta text-muted-foreground tabular-nums sm:block">
        {n}
      </span>
      <div className="flex min-w-0 flex-col gap-0.5 sm:contents">
        <span className="flex min-w-0 items-center gap-2">
          <ModelLogo model={row.key} />
          <span className="min-w-0 text-foreground text-meta" translate="no">
            <TruncatedText>{row.key}</TruncatedText>
          </span>
        </span>
        <span className="flex min-w-0 items-center gap-1.5 sm:contents">
          <HugeiconsIcon
            icon={ArrowRight02Icon}
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground sm:size-4"
          />
          <span className="flex min-w-0 items-center gap-2">
            <ModelLogo model={row.value} />
            <span
              className="min-w-0 text-meta text-muted-foreground sm:text-foreground"
              translate="no"
            >
              <TruncatedText>{row.value}</TruncatedText>
            </span>
          </span>
        </span>
      </div>
      <Menu>
        <MenuTrigger
          render={
            <Button
              aria-label={t("modelMappings.rowActions", { n })}
              className={ICON_BUTTON_PULL["icon-sm"].end}
              ref={menuRef}
              size="icon-sm"
              variant="quiet"
            />
          }
        >
          <HugeiconsIcon icon={EllipsisVerticalIcon} aria-hidden="true" />
        </MenuTrigger>
        <MenuPopup align="end" className="min-w-44">
          <MenuItem
            onClick={() => {
              onEdit(row);
            }}
          >
            <HugeiconsIcon icon={PencilEdit01Icon} aria-hidden="true" />
            {t("modelMappings.edit")}
          </MenuItem>
          <MenuItem
            disabled={filtering || index === 0}
            onClick={() => {
              onMove(index, index - 1);
            }}
          >
            <HugeiconsIcon icon={ArrowUp02Icon} aria-hidden="true" />
            {t("modelMappings.moveUp")}
          </MenuItem>
          <MenuItem
            disabled={filtering || index === count - 1}
            onClick={() => {
              onMove(index, index + 1);
            }}
          >
            <HugeiconsIcon icon={ArrowDown02Icon} aria-hidden="true" />
            {t("modelMappings.moveDown")}
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            onClick={() => {
              onDelete(rowId);
            }}
            variant="destructive"
          >
            <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
            {t("modelMappings.delete")}
          </MenuItem>
        </MenuPopup>
      </Menu>
      {error ? (
        <p
          className="col-span-full py-1 text-destructive-foreground text-xs sm:col-start-3"
          role="alert"
        >
          {error}
        </p>
      ) : null}
    </li>
  );
});

function MappingEditor({
  initialKey,
  initialValue,
  isNew,
  onApply,
}: {
  initialKey: string;
  initialValue: string;
  isNew: boolean;
  onApply: (key: string, value: string) => void;
}): JSX.Element {
  const { t } = useT("settings");
  const [key, setKey] = useState(initialKey);
  const [value, setValue] = useState(initialValue);
  const ready = key.trim() !== "" && value.trim() !== "";

  return (
    <DialogPopup size="xl">
      <form
        className="flex min-h-0 flex-col"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          // Portalled but still inside the card's form in React: keep this submit from saving it.
          event.stopPropagation();
          if (ready) onApply(key.trim(), value.trim());
        }}
      >
        <DialogHeader>
          <DialogTitle>{isNew ? t("modelMappings.add") : t("modelMappings.edit")}</DialogTitle>
          <DialogDescription>{t("modelMappings.editorDescription")}</DialogDescription>
        </DialogHeader>
        <DialogPanel className="grid gap-4 sm:grid-cols-2 sm:gap-3">
          <Field className="min-w-0 items-stretch">
            <FieldLabel>{t("modelMappings.match")}</FieldLabel>
            <InputGroup>
              <InputGroupAddon>
                <ModelLogo model={key || t("modelMappings.matchPlaceholder")} />
              </InputGroupAddon>
              <InputGroupInput
                maxLength={256}
                autoComplete="off"
                onChange={(event) => {
                  setKey(noSpaces(event.target.value));
                }}
                placeholder={t("modelMappings.matchPlaceholder")}
                spellCheck={false}
                value={key}
              />
            </InputGroup>
            <FieldDescription className="text-pretty">
              {t("modelMappings.matchHint")}
            </FieldDescription>
          </Field>
          <Field className="min-w-0 items-stretch">
            <FieldLabel>{t("modelMappings.target")}</FieldLabel>
            <InputGroup>
              <InputGroupAddon>
                <ModelLogo model={value || t("modelMappings.targetPlaceholder")} />
              </InputGroupAddon>
              <InputGroupInput
                maxLength={256}
                autoComplete="off"
                onChange={(event) => {
                  setValue(noSpaces(event.target.value));
                }}
                placeholder={t("modelMappings.targetPlaceholder")}
                spellCheck={false}
                value={value}
              />
            </InputGroup>
            <FieldDescription className="text-pretty">
              {t("modelMappings.targetHint")}
            </FieldDescription>
          </Field>
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="ghost" />}>
            {t("common:actions.cancel")}
          </DialogClose>
          <Button disabled={!ready} type="submit">
            <HugeiconsIcon icon={isNew ? PlusSignIcon : Tick02Icon} aria-hidden="true" />
            {isNew ? t("modelMappings.add") : t("modelMappings.apply")}
          </Button>
        </DialogFooter>
      </form>
    </DialogPopup>
  );
}
