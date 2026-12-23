import { AiBrain01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import {
  createContext,
  type JSX,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import { ShareBar } from "@/components/charts/share-bar";
import { DataTable, type DataTableColumn } from "@/components/shared/data-table";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorState } from "@/components/shared/error-state";
import { ListCard } from "@/components/shared/list-card";
import { TableSkeleton } from "@/components/shared/loading-state";
import { SectionCard } from "@/components/shared/section-card";
import { TokenCell } from "@/components/shared/token-cell";
import { TruncatedText } from "@/components/shared/truncated-text";
import { Skeleton } from "@/components/ui/skeleton";
import { usePrefersReducedMotion } from "@/hooks/use-prefers-reduced-motion";
import { modelMixQuery } from "@/lib/api/observe";
import type { ModelMixEntry } from "@/lib/api/types";
import { formatCompact, formatCredits, formatNumber } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { type MixSource, modelSlices } from "./aggregate";
import { MODEL_COLORS, OTHER_MODEL_COLOR } from "./colors";
import type { RingSlice } from "./model-mix-donut";
import { useTotalsFailed } from "./totals";

const ModelMixDonut = lazy(() => import("./model-mix-donut"));

const RING_MODELS = MODEL_COLORS.length;
export const MIX_FOOTER = "min-h-12 justify-end sm:min-h-14";

const MIX_TABLE_ROWS = RING_MODELS;

export function mixHiddenCount(items: readonly MixItem[], restId?: string): number {
  const hasRest = restId !== undefined && items.some((item) => item.id === restId);
  const shown = hasRest && items.length - 1 <= RING_MODELS ? items.length : MIX_TABLE_ROWS;
  return Math.max(0, items.length - shown);
}

export interface MixItem extends MixSource {
  id: string;
  tokens:
    | Pick<ModelMixEntry, "inTokens" | "outTokens" | "cacheReadTokens" | "cacheWriteTokens">
    | number;
}

interface MixRow {
  item: MixItem;
  color: string;
  share: number;
}

const mixRowId = (row: MixRow): string => row.item.id;

const MixHoverContext = createContext<number | null>(null);

function MixFocus({
  index,
  className,
  children,
}: {
  index: number;
  className: string | undefined;
  children: ReactNode;
}): JSX.Element {
  const hovered = useContext(MixHoverContext);
  return (
    <div
      className={cn(
        "transition-opacity",
        hovered !== null && hovered !== index && "opacity-50",
        className,
      )}
    >
      {children}
    </div>
  );
}

function ColorDot({ color }: { color: string }): JSX.Element {
  return (
    <span
      aria-hidden="true"
      className="size-2 shrink-0 rounded-full"
      style={{ backgroundColor: color }}
    />
  );
}

type MixNameRenderer = (item: MixItem) => ReactNode;

function ModelName({
  row,
  renderName,
}: {
  row: MixRow;
  renderName?: MixNameRenderer;
}): JSX.Element {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <ColorDot color={row.color} />
      {renderName ? renderName(row.item) : <TruncatedText>{row.item.model}</TruncatedText>}
    </span>
  );
}

function Tokens({ tokens }: { tokens: MixItem["tokens"] }): JSX.Element {
  const { lang } = useT();
  if (typeof tokens === "number") {
    return <span className="tabular-nums">{formatCompact(tokens, lang)}</span>;
  }
  return (
    <TokenCell
      cacheReadTokens={tokens.cacheReadTokens}
      cacheWriteTokens={tokens.cacheWriteTokens}
      inTokens={tokens.inTokens}
      outTokens={tokens.outTokens}
    />
  );
}

type MixBreakpoint = "lg" | "xl";

const BESIDE: Record<MixBreakpoint, { row: string; ring: string; table: string }> = {
  lg: {
    row: "@lg:flex-row @lg:items-center",
    ring: "@lg:max-w-56",
    table: "@lg:self-stretch @lg:border-s @lg:border-t-0",
  },
  xl: {
    row: "@xl:flex-row @xl:items-center",
    ring: "@xl:max-w-56",
    table: "@xl:self-stretch @xl:border-s @xl:border-t-0",
  },
};

function mixWithRest(
  items: readonly MixItem[],
  rest: MixItem,
  metricOf: (item: MixItem) => number,
  total: number,
  otherLabel: string,
): { ring: RingSlice[]; rows: MixRow[] } {
  const named = items.filter((item) => item !== rest).sort((a, b) => metricOf(b) - metricOf(a));
  const others = named.slice(RING_MODELS);
  const share = (item: MixItem) => (total > 0 ? metricOf(item) / total : 0);
  const rows: MixRow[] = named
    .slice(0, RING_MODELS)
    .map((item, index) => ({ item, color: MODEL_COLORS[index], share: share(item) }));
  if (others.length === 0) {
    rows.push({ item: rest, color: OTHER_MODEL_COLOR, share: share(rest) });
  }
  const ring: RingSlice[] = rows.map((row) => ({
    label: row.item.model,
    value: metricOf(row.item),
    maxValue: total,
    color: row.color,
  }));
  if (others.length > 0) {
    ring.push({
      label: otherLabel,
      value: others.reduce((sum, item) => sum + metricOf(item), metricOf(rest)),
      maxValue: total,
      color: OTHER_MODEL_COLOR,
    });
  }
  return { ring, rows };
}

export function ModelMixSkeleton({
  besideFrom = "lg",
}: {
  besideFrom?: MixBreakpoint;
} = {}): JSX.Element {
  return (
    <div
      aria-hidden="true"
      className={cn("flex flex-1 flex-col items-center gap-4", BESIDE[besideFrom].row)}
    >
      <Skeleton className="aspect-square w-full max-w-56 shrink-0 rounded-full" />
      <TableSkeleton columns={4} rows={MIX_TABLE_ROWS} />
    </div>
  );
}

export function ModelMixPanel({
  items,
  by,
  caption,
  chartLabel,
  nameHeader,
  renderName,
  restId,
  besideFrom = "lg",
}: {
  items: readonly MixItem[];
  by?: "credits" | "reqs";
  caption: string;
  chartLabel?: string;
  nameHeader?: string;
  renderName?: MixNameRenderer;
  restId?: string;
  besideFrom?: MixBreakpoint;
}): JSX.Element {
  const { t, lang } = useT("overview");
  const reducedMotion = usePrefersReducedMotion();
  const [hovered, setHovered] = useState<number | null>(null);
  const otherLabel = t("modelMix.other");

  const mix = useMemo(() => {
    const { slices, metric, total } = modelSlices(items, RING_MODELS, otherLabel, by);
    const metricOf = (item: MixItem) => (metric === "credits" ? item.credits : item.reqs);
    const rest = restId === undefined ? undefined : items.find((item) => item.id === restId);
    if (rest) return { ...mixWithRest(items, rest, metricOf, total, otherLabel), metric };
    const ring: RingSlice[] = slices.map((slice, index) => ({
      ...slice,
      color: index < RING_MODELS ? MODEL_COLORS[index] : OTHER_MODEL_COLOR,
    }));
    const sorted = [...items].sort((a, b) => metricOf(b) - metricOf(a));
    const rows: MixRow[] = sorted.slice(0, MIX_TABLE_ROWS).map((item, index) => ({
      item,
      color: MODEL_COLORS[index] ?? OTHER_MODEL_COLOR,
      share: total > 0 ? metricOf(item) / total : 0,
    }));
    return { ring, metric, rows };
  }, [items, otherLabel, by, restId]);

  const columns = useMemo<DataTableColumn<MixRow>[]>(() => {
    const focus = (index: number, className: string | undefined, children: ReactNode) => (
      <MixFocus className={className} index={index}>
        {children}
      </MixFocus>
    );
    return [
      {
        id: "model",
        header: nameHeader ?? t("modelMix.model"),
        cell: (row, index) =>
          focus(
            index,
            "flex min-w-0 flex-col gap-1.5",
            <>
              <ModelName renderName={renderName} row={row} />
              <ShareBar className="max-w-40" color={row.color} value={row.share} />
            </>,
          ),
        className: "w-full max-w-0",
      },
      {
        id: "reqs",
        header: t("modelMix.requests"),
        align: "end",
        className: "w-px whitespace-nowrap",
        cell: (row, index) =>
          focus(index, "text-muted-foreground", formatNumber(row.item.reqs, lang)),
      },
      {
        id: "tokens",
        header: t("modelMix.tokens"),
        className: "hidden w-px whitespace-nowrap @lg/data-table:table-cell",
        headerClassName: "hidden @lg/data-table:table-cell",
        cell: (row, index) => focus(index, undefined, <Tokens tokens={row.item.tokens} />),
      },
      {
        id: "credits",
        header: t("modelMix.credits"),
        align: "end",
        className: "w-px whitespace-nowrap",
        cell: (row, index) => focus(index, "font-medium", formatCredits(row.item.credits, 2, lang)),
      },
    ];
  }, [t, lang, nameHeader, renderName]);

  const onRowHover = useCallback(
    (row: MixRow | null) => {
      setHovered(row ? mix.rows.indexOf(row) : null);
    },
    [mix.rows],
  );
  const renderCard = useCallback(
    (row: MixRow) => (
      <ListCard title={<ModelName renderName={renderName} row={row} />} variant="row">
        <ShareBar className="max-w-40" color={row.color} value={row.share} />
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-meta">
          <div className="flex min-w-0 flex-col gap-0.5">
            <dt className="text-muted-foreground">{t("modelMix.requests")}</dt>
            <dd className="tabular-nums">{formatNumber(row.item.reqs, lang)}</dd>
          </div>
          <div className="flex min-w-0 flex-col gap-0.5">
            <dt className="text-muted-foreground">{t("modelMix.credits")}</dt>
            <dd className="tabular-nums">{formatCredits(row.item.credits, 2, lang)}</dd>
          </div>
          <div className="col-span-2 flex min-w-0 flex-col gap-0.5">
            <dt className="text-muted-foreground">{t("modelMix.tokens")}</dt>
            <dd className="min-w-0">
              <Tokens tokens={row.item.tokens} />
            </dd>
          </div>
        </dl>
      </ListCard>
    ),
    [renderName, t, lang],
  );

  const credits = mix.metric === "credits";
  return (
    <div className={cn("flex min-w-0 flex-1 flex-col", BESIDE[besideFrom].row)}>
      <figure
        aria-label={
          chartLabel ?? t(credits ? "modelMix.chartLabel" : "modelMix.chartLabelRequests")
        }
        className={cn("w-full max-w-64 shrink-0 self-center p-4", BESIDE[besideFrom].ring)}
      >
        <Suspense
          fallback={<Skeleton className="mx-auto aspect-square w-full max-w-56 rounded-full" />}
        >
          <ModelMixDonut
            centerLabel={t(credits ? "modelMix.centerCredits" : "modelMix.centerRequests")}
            fractionDigits={credits ? 2 : 0}
            hoveredIndex={hovered}
            onHoverChange={setHovered}
            reducedMotion={reducedMotion}
            shareLabel={t("modelMix.share")}
            slices={mix.ring}
          />
        </Suspense>
      </figure>
      <div className={cn("min-w-0 flex-1 border-border-subtle border-t", BESIDE[besideFrom].table)}>
        <MixHoverContext.Provider value={hovered}>
          <DataTable
            caption={caption}
            cardLayout="divided"
            cardsBelow="xs"
            columns={columns}
            data={mix.rows}
            density="comfortable"
            getRowId={mixRowId}
            inset
            onRowHover={onRowHover}
            renderCard={renderCard}
          />
        </MixHoverContext.Provider>
      </div>
    </div>
  );
}

function mixItem(entry: ModelMixEntry): MixItem {
  return {
    id: entry.model,
    model: entry.model,
    reqs: entry.reqs,
    credits: entry.credits,
    tokens: entry,
  };
}

export function ModelMixCard(): JSX.Element {
  const { t } = useT("overview");
  const query = useQuery(modelMixQuery());
  const totalsFailed = useTotalsFailed();
  const models = query.data;
  const items = useMemo(() => models?.map(mixItem), [models]);
  const rest = items ? mixHiddenCount(items) : 0;

  let body: JSX.Element;
  let slim = false;
  if (!items) {
    if (query.isError) {
      body = totalsFailed ? (
        <ErrorState notLoaded />
      ) : (
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          title={t("errors.modelMix")}
        />
      );
    } else {
      body = <ModelMixSkeleton />;
    }
  } else if (items.length === 0) {
    body = (
      <EmptyState
        description={t("traffic.noTrafficBody")}
        icon={AiBrain01Icon}
        title={t("modelMix.empty")}
        variant="compact"
      />
    );
  } else {
    slim = true;
    body = (
      <>
        {query.isError && !totalsFailed ? (
          <ErrorState
            compact
            error={query.error}
            onRetry={() => void query.refetch()}
            title={t("errors.modelMix")}
          />
        ) : null}
        <ModelMixPanel caption={t("modelMix.title")} items={items} />
      </>
    );
  }

  return (
    <SectionCard
      description={t("modelMix.description")}
      descriptionVariant="inline"
      footer={rest > 0 ? <p>{t("modelMix.moreModels", { count: rest })}</p> : undefined}
      footerClassName={MIX_FOOTER}
      icon={AiBrain01Icon}
      id="overview-model-mix"
      slim={slim}
      title={t("modelMix.title")}
    >
      {body}
    </SectionCard>
  );
}
