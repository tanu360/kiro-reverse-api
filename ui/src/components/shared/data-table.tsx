import { ArrowDown02Icon, ArrowUp02Icon, ArrowUpDownIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type ColumnDef, tableFeatures, useTable } from "@tanstack/react-table";
import {
  createContext,
  Fragment,
  type JSX,
  type KeyboardEvent,
  type MouseEvent,
  memo,
  type ReactNode,
  useContext,
  useId,
  useMemo,
  useState,
} from "react";
import { CARD_GRID_CLASS, ListCardSkeleton } from "@/components/shared/list-card";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useLatest } from "@/hooks/use-latest";
import { useT } from "@/lib/i18n";
import { cn, placeholderKeys } from "@/lib/utils";

export interface DataTableColumn<T> {
  id: string;
  header: ReactNode;
  cell: (row: T, index: number) => ReactNode;
  sortable?: boolean;
  align?: "start" | "end" | "center";
  width?: string;
  className?: string;
  headerClassName?: string;
  sticky?: boolean | "start" | "end";
}

export interface DataTableSort {
  id: string;
  desc: boolean;
}

export interface DataTableCardContext {
  selected: boolean;
  toggleSelected: () => void;
}

interface DataTableProps<T> {
  columns: DataTableColumn<T>[];
  data: T[];
  getRowId: (row: T, index: number) => string;
  sort?: DataTableSort | null;
  onSortChange?: (sort: DataTableSort) => void;
  defaultSortDesc?: (columnId: string) => boolean;
  selection?: {
    selected: ReadonlySet<string>;
    onChange: (next: Set<string>) => void;
    rowLabel: (row: T) => string;
  };
  onRowClick?: (row: T) => void;
  onRowHover?: (row: T | null) => void;
  rowLabel?: (row: T) => string;
  rowDescription?: (row: T) => string;
  cardsBelow?: CardsBelow;
  renderCard?: (row: T, ctx: DataTableCardContext) => ReactNode;
  renderCardSkeleton?: () => ReactNode;
  cardLayout?: "stack" | "grid" | "divided";
  renderMobileCard?: (row: T, ctx: DataTableCardContext) => ReactNode;
  loading?: boolean;
  pageSize?: number;
  emptyState?: ReactNode;
  filtered?: boolean;
  caption?: string;
  className?: string;
  bleed?: boolean;
  inset?: boolean;
  density?: "compact" | "comfortable";
  refreshKey?: unknown;
}

type CardsBelow = "xs" | "lg" | "2xl" | "3xl" | "4xl" | "5xl";

export const DataTableInsetContext = createContext(false);

const BLEED_WRAPPER = "-mx-4";
const INSET_TABLE = "[&_tr>*:first-child]:ps-4 [&_tr>*:last-child]:pe-4";
const DENSITY_CLASS = { compact: undefined, comfortable: "[&_tbody_td]:py-3" } as const;

// Static class strings so Tailwind sees every class.
const CARD_SWITCH: Record<CardsBelow, { cards: string; table: string }> = {
  xs: { cards: "@xs/data-table:hidden", table: "hidden @xs/data-table:block" },
  lg: { cards: "@lg/data-table:hidden", table: "hidden @lg/data-table:block" },
  "2xl": { cards: "@2xl/data-table:hidden", table: "hidden @2xl/data-table:block" },
  "3xl": { cards: "@3xl/data-table:hidden", table: "hidden @3xl/data-table:block" },
  "4xl": { cards: "@4xl/data-table:hidden", table: "hidden @4xl/data-table:block" },
  "5xl": { cards: "@5xl/data-table:hidden", table: "hidden @5xl/data-table:block" },
};
const GRID_ROWS_BELOW_2XL =
  "@max-2xl:gap-0 @max-2xl:divide-y @max-2xl:divide-border-subtle @max-2xl:*:*:gap-3 @max-2xl:*:*:rounded-none @max-2xl:*:*:border-0 @max-2xl:*:*:p-4";
const CARD_LIST_CLASS = {
  stack: "flex flex-col gap-2",
  grid: cn(CARD_GRID_CLASS, GRID_ROWS_BELOW_2XL),
  divided: "flex flex-col divide-y divide-border-subtle",
} as const;
const CARD_LIST_PAD = {
  stack: { inset: "p-4", bleed: "px-4" },
  grid: { inset: "@2xl:p-4", bleed: "@2xl:px-4" },
} as const;

const INTERACTIVE_SELECTOR =
  'a, button, input, select, textarea, label, summary, [role="button"], [role="checkbox"], [role="link"], [role="menuitem"], [role="switch"], [role="tab"], [contenteditable="true"], [data-row-interactive]';

function fromInteractiveChild(event: { target: EventTarget; currentTarget: EventTarget }): boolean {
  const target = event.target as HTMLElement | null;
  if (!target || target === event.currentTarget) return false;
  const row = event.currentTarget as HTMLElement;
  // Portalled menus and dialogs still bubble clicks to the row in React; ignore those.
  if (!row.contains(target)) return true;
  const hit = target.closest(INTERACTIVE_SELECTOR);
  return hit !== null && row.contains(hit);
}

const ALIGN_CLASS = {
  start: "text-left",
  center: "text-center",
  end: "text-right tabular-nums",
} as const;
const STICKY_BASE =
  "sticky z-1 bg-card in-[thead]:bg-[linear-gradient(var(--row-head),var(--row-head))] [tbody>tr:is(:hover,:focus-visible):not([data-state=selected]):not(:has([aria-haspopup=menu][aria-expanded=true]))>&]:bg-[linear-gradient(var(--row-hover),var(--row-hover))] [tbody>tr:not([data-state=selected]):has([aria-haspopup=menu][aria-expanded=true])>&]:bg-[linear-gradient(color-mix(in_srgb,var(--row-selected)_50%,transparent),color-mix(in_srgb,var(--row-selected)_50%,transparent))] [tbody>tr[data-state=selected]>&]:bg-[linear-gradient(var(--row-selected),var(--row-selected))] [tbody>tr[data-state=selected]:hover>&]:bg-[linear-gradient(var(--row-selected-hover),var(--row-selected-hover))]";
const STICKY_CLASS = {
  start: cn(
    STICKY_BASE,
    "left-0 in-data-overflow-start:shadow-[inset_-1px_0_0_var(--border-subtle)]",
  ),
  end: cn(STICKY_BASE, "right-0 in-data-overflow-end:shadow-[inset_1px_0_0_var(--border-subtle)]"),
} as const;
const ROW_FOCUS =
  "cursor-pointer outline-none focus-visible:bg-(--row-hover) focus-visible:after:pointer-events-none focus-visible:after:absolute focus-visible:after:inset-0 focus-visible:after:z-2 focus-visible:after:outline focus-visible:after:outline-1 focus-visible:after:-outline-offset-1 focus-visible:after:outline-ring";

function stickyClass(sticky: DataTableColumn<unknown>["sticky"]): string | undefined {
  if (!sticky) return undefined;
  return STICKY_CLASS[sticky === "end" ? "end" : "start"];
}
const coreFeatures = tableFeatures({});
const SKELETON_LINE = {
  name: "grid w-full grid-cols-[minmax(0,--spacing(24))] items-center",
  meta: "grid w-full grid-cols-[minmax(0,--spacing(14))] items-center",
} as const;
const SKELETON_ALIGN = {
  start: "justify-start",
  center: "justify-center",
  end: "justify-end",
} as const;
const DEFAULT_SKELETON_ROWS = 5;
const MAX_SKELETON_ROWS = 10;
const SKELETON_CARDS = 3;

interface Boxed<T> {
  value: T;
}

interface RowActions<T> {
  click: (row: T, event: MouseEvent<HTMLElement>) => void;
  keyDown: (row: T, event: KeyboardEvent<HTMLElement>) => void;
  hover: (row: T | null) => void;
  toggle: (id: string) => void;
}

interface RowProps<T> {
  id: string;
  index: number;
  original: T;
  data: readonly T[];
  refresh: unknown;
  selected: boolean;
  hoverable: boolean;
  actions: RowActions<T>;
}

function hoverHandlers<T>(
  hoverable: boolean,
  row: T,
  actions: RowActions<T>,
): { onPointerEnter: () => void; onPointerLeave: () => void } | undefined {
  return hoverable
    ? {
        onPointerEnter: () => {
          actions.hover(row);
        },
        onPointerLeave: () => {
          actions.hover(null);
        },
      }
    : undefined;
}

function DataTableRowImpl<T>({
  id,
  index,
  original,
  selected,
  hoverable,
  actions,
  columns,
  selectLabel,
  clickable,
  label,
  description,
}: RowProps<T> & {
  columns: DataTableColumn<T>[];
  selectLabel: string | undefined;
  clickable: boolean;
  label: string | undefined;
  description: string | undefined;
}): JSX.Element {
  return (
    <TableRow
      aria-description={description}
      aria-haspopup={label ? "dialog" : undefined}
      aria-label={label}
      className={cn(clickable && ROW_FOCUS)}
      data-row-id={id}
      data-row-index={index}
      data-state={selected ? "selected" : undefined}
      onClick={
        clickable
          ? (event) => {
              actions.click(original, event);
            }
          : undefined
      }
      onKeyDown={
        clickable
          ? (event) => {
              actions.keyDown(original, event);
            }
          : undefined
      }
      tabIndex={clickable ? 0 : undefined}
      {...hoverHandlers(hoverable, original, actions)}
    >
      {selectLabel !== undefined ? (
        <TableCell className="w-px">
          <Checkbox
            aria-label={selectLabel}
            checked={selected}
            onCheckedChange={() => {
              actions.toggle(id);
            }}
          />
        </TableCell>
      ) : null}
      {columns.map((column) => (
        <TableCell
          className={cn(
            ALIGN_CLASS[column.align ?? "start"],
            stickyClass(column.sticky),
            column.className,
          )}
          key={column.id}
        >
          {column.cell(original, index)}
        </TableCell>
      ))}
    </TableRow>
  );
}

const DataTableRow = memo(DataTableRowImpl) as typeof DataTableRowImpl;

function DataTableCardItemImpl<T>({
  id,
  index,
  original,
  selected,
  hoverable,
  actions,
  renderCard,
}: RowProps<T> & {
  renderCard: (row: T, ctx: DataTableCardContext) => ReactNode;
}): JSX.Element {
  return (
    <li
      data-row-id={id}
      data-row-index={index}
      data-state={selected ? "selected" : undefined}
      {...hoverHandlers(hoverable, original, actions)}
    >
      {renderCard(original, {
        selected,
        toggleSelected: () => {
          actions.toggle(id);
        },
      })}
    </li>
  );
}

const DataTableCardItem = memo(DataTableCardItemImpl) as typeof DataTableCardItemImpl;

export function DataTable<T>({
  columns,
  data,
  getRowId,
  sort,
  onSortChange,
  defaultSortDesc,
  selection,
  onRowClick,
  onRowHover,
  rowLabel,
  rowDescription,
  cardsBelow,
  renderCard,
  renderCardSkeleton,
  cardLayout = "stack",
  renderMobileCard,
  loading = false,
  pageSize,
  emptyState,
  filtered = false,
  caption,
  className,
  bleed = false,
  inset: insetProp,
  density = "compact",
  refreshKey,
}: DataTableProps<T>): JSX.Element {
  const { t } = useT();
  const selectAllId = useId();
  const insetFromCard = useContext(DataTableInsetContext);
  const inset = insetProp ?? insetFromCard;

  // TanStack requires object rows and T is open, so box each value.
  const boxed = useMemo(() => data.map((value) => ({ value })), [data]);
  const tableColumns = useMemo<ColumnDef<typeof coreFeatures, Boxed<T>>[]>(
    () => columns.map((column) => ({ id: column.id })),
    [columns],
  );
  const table = useTable({
    features: coreFeatures,
    data: boxed,
    columns: tableColumns,
    getRowId: (row: Boxed<T>, index: number) => getRowId(row.value, index),
  });
  const rows = table.getRowModel().rows.map((row) => ({
    id: row.id,
    index: row.index,
    original: row.original.value,
  }));
  const rowIds = rows.map((row) => row.id);

  const selected = selection?.selected;
  const selectedCount = selected ? rowIds.filter((id) => selected.has(id)).length : 0;
  const allSelected = rowIds.length > 0 && selectedCount === rowIds.length;
  const someSelected = selectedCount > 0 && !allSelected;

  const toggleAll = () => {
    if (!selection) return;
    if (allSelected) {
      selection.onChange(new Set());
      return;
    }
    const next = new Set(selection.selected);
    for (const id of rowIds) next.add(id);
    selection.onChange(next);
  };

  const latest = useLatest({ selection, onRowClick, onRowHover });
  const [actions] = useState<RowActions<T>>(() => ({
    click: (row, event) => {
      if (fromInteractiveChild(event)) return;
      latest.current.onRowClick?.(row);
    },
    keyDown: (row, event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      latest.current.onRowClick?.(row);
    },
    hover: (row) => latest.current.onRowHover?.(row),
    toggle: (id) => {
      const current = latest.current.selection;
      if (!current) return;
      const next = new Set(current.selected);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      current.onChange(next);
    },
  }));

  const sortBy = (column: DataTableColumn<T>) => {
    if (!onSortChange) return;
    if (sort?.id === column.id) {
      onSortChange({ id: column.id, desc: !sort.desc });
      return;
    }
    onSortChange({ id: column.id, desc: defaultSortDesc?.(column.id) ?? false });
  };

  const hoverable = onRowHover !== undefined;

  const showEmpty = !loading && rows.length === 0;
  const showSkeleton = loading && rows.length === 0;
  const skeletonRows = Math.min(pageSize ?? DEFAULT_SKELETON_ROWS, MAX_SKELETON_ROWS);
  const wrapperClass = cn("@container/data-table min-w-0", bleed && BLEED_WRAPPER);

  if (showEmpty && !filtered) {
    return (
      <div className={wrapperClass} data-slot="data-table">
        <div data-slot="data-table-empty">{emptyState}</div>
      </div>
    );
  }

  const cardRenderer = renderCard ?? renderMobileCard;
  const cardSwitch = cardRenderer
    ? CARD_SWITCH[cardsBelow ?? (renderCard ? "2xl" : "lg")]
    : undefined;
  const cardListClass = cn(
    CARD_LIST_CLASS[cardLayout],
    cardLayout !== "divided" &&
      (bleed ? CARD_LIST_PAD[cardLayout].bleed : inset && CARD_LIST_PAD[cardLayout].inset),
  );
  const skeletonListClass =
    cardLayout === "grid"
      ? cn(CARD_GRID_CLASS, bleed ? CARD_LIST_PAD.stack.bleed : inset && CARD_LIST_PAD.stack.inset)
      : cardListClass;

  const cards =
    cardRenderer && cardSwitch && !showEmpty ? (
      <div className={cardSwitch.cards} data-slot="data-table-cards">
        {showSkeleton ? (
          <div aria-busy="true" className={skeletonListClass}>
            {placeholderKeys("card", cardLayout === "divided" ? skeletonRows : SKELETON_CARDS).map(
              (key) => (
                <Fragment key={key}>
                  {renderCardSkeleton ? (
                    renderCardSkeleton()
                  ) : cardLayout === "divided" ? (
                    <ListCardSkeleton lines={2} variant="row" />
                  ) : (
                    <Skeleton className="h-20 w-full rounded-xl" />
                  )}
                </Fragment>
              ),
            )}
          </div>
        ) : (
          <>
            {selection && rows.length > 0 ? (
              <label
                className="flex cursor-pointer items-center gap-3 border-border-subtle border-b px-4 py-2.5 text-meta text-muted-foreground transition-colors hover:text-foreground"
                data-slot="data-table-select-all"
                htmlFor={selectAllId}
              >
                <Checkbox
                  aria-label={t("table.selectAll")}
                  checked={allSelected}
                  id={selectAllId}
                  indeterminate={someSelected}
                  onCheckedChange={toggleAll}
                />
                {t("table.selectAll")}
              </label>
            ) : null}
            <ul aria-label={caption} className={cardListClass}>
              {rows.map((row) => (
                <DataTableCardItem<T>
                  actions={actions}
                  data={data}
                  refresh={refreshKey}
                  hoverable={hoverable}
                  id={row.id}
                  index={row.index}
                  key={row.id}
                  original={row.original}
                  renderCard={cardRenderer}
                  selected={selected?.has(row.id) ?? false}
                />
              ))}
            </ul>
          </>
        )}
      </div>
    ) : null;

  return (
    <div className={wrapperClass} data-slot="data-table">
      {cards}
      <div className={cn("min-w-0", cardSwitch?.table)} data-slot="data-table-view">
        <Table
          aria-busy={loading || undefined}
          className={cn((inset || bleed) && INSET_TABLE, DENSITY_CLASS[density], className)}
        >
          {caption ? <TableCaption className="sr-only">{caption}</TableCaption> : null}
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {selection ? (
                <TableHead className="w-px">
                  <Checkbox
                    aria-label={t("table.selectAll")}
                    checked={allSelected}
                    disabled={rowIds.length === 0}
                    indeterminate={someSelected}
                    onCheckedChange={toggleAll}
                  />
                </TableHead>
              ) : null}
              {columns.map((column) => {
                const active = sort?.id === column.id;
                const ariaSort = column.sortable
                  ? active
                    ? sort.desc
                      ? "descending"
                      : "ascending"
                    : "none"
                  : undefined;
                const SortIcon = active
                  ? sort.desc
                    ? ArrowDown02Icon
                    : ArrowUp02Icon
                  : ArrowUpDownIcon;
                return (
                  <TableHead
                    aria-sort={ariaSort}
                    className={cn(
                      ALIGN_CLASS[column.align ?? "start"],
                      stickyClass(column.sticky),
                      column.headerClassName,
                    )}
                    key={column.id}
                    style={column.width ? { width: column.width } : undefined}
                  >
                    {column.sortable && onSortChange ? (
                      <button
                        className={cn(
                          "group/sort -mx-1 inline-flex h-10 cursor-pointer items-center gap-1 rounded-md px-1 transition-colors hover:text-foreground focus-outline-inset",
                          active && "text-foreground",
                          column.align === "end" && "flex-row-reverse",
                        )}
                        onClick={() => {
                          sortBy(column);
                        }}
                        type="button"
                      >
                        {column.header}
                        <HugeiconsIcon
                          icon={SortIcon}
                          aria-hidden="true"
                          className={cn(
                            "size-3.5 shrink-0 transition-opacity",
                            !active &&
                              "opacity-0 group-hover/sort:opacity-60 group-focus-visible/sort:opacity-60",
                          )}
                        />
                      </button>
                    ) : (
                      column.header
                    )}
                  </TableHead>
                );
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {showSkeleton
              ? placeholderKeys("row", skeletonRows).map((key) => (
                  <TableRow aria-hidden="true" className="hover:bg-transparent" key={key}>
                    {selection ? (
                      <TableCell className="w-px pe-0">
                        <Skeleton className="size-4" />
                      </TableCell>
                    ) : null}
                    {columns.map((column) => (
                      <TableCell className={column.className} key={column.id}>
                        <div className="flex flex-col">
                          <span
                            className={cn(
                              SKELETON_LINE.name,
                              "h-5",
                              SKELETON_ALIGN[column.align ?? "start"],
                            )}
                          >
                            <Skeleton className="h-3.5" />
                          </span>
                          <span
                            className={cn(
                              SKELETON_LINE.meta,
                              "h-3.5",
                              SKELETON_ALIGN[column.align ?? "start"],
                            )}
                          >
                            <Skeleton className="h-3" />
                          </span>
                        </div>
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              : null}
            {rows.map((row) => {
              const label = onRowClick && rowLabel ? rowLabel(row.original) : undefined;
              const description =
                label && rowDescription ? rowDescription(row.original) : undefined;
              return (
                <DataTableRow<T>
                  actions={actions}
                  clickable={onRowClick !== undefined}
                  columns={columns}
                  data={data}
                  refresh={refreshKey}
                  description={description}
                  hoverable={hoverable}
                  id={row.id}
                  index={row.index}
                  key={row.id}
                  label={label}
                  original={row.original}
                  selected={selected?.has(row.id) ?? false}
                  selectLabel={
                    selection
                      ? t("table.selectRow", { label: selection.rowLabel(row.original) })
                      : undefined
                  }
                />
              );
            })}
          </TableBody>
        </Table>
      </div>
      {showEmpty ? <div data-slot="data-table-empty">{emptyState}</div> : null}
    </div>
  );
}
