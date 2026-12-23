import {
  CircleCheckIcon,
  CircleXIcon,
  HandIcon,
  ListChecksIcon,
  Search01Icon,
  XIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type JSX, useEffect, useRef, useState } from "react";
import { InfoHint } from "@/components/shared/info-hint";
import {
  FilterBar,
  PageSizeSelect,
  SortSelect,
  type StatusTab,
  StatusTabs,
} from "@/components/shared/table-toolbar";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { useElementWidth } from "@/hooks/use-element-width";
import { useKeyShortcut } from "@/hooks/use-key-shortcut";
import { useLatest } from "@/hooks/use-latest";
import type { RequestCounts } from "@/lib/api/requests";
import { formatNumber } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { REQUEST_SORTS, type RequestSort, type RequestsSearch } from "@/routes/-search";
import { defaultSortDesc, PAGE_SIZES } from "./request-model";

const SEARCH_DEBOUNCE_MS = 250;

const SHORT_PLACEHOLDER_BELOW = 448;

type StatusValue = RequestsSearch["status"];
type StatusTabValue = "all" | NonNullable<StatusValue>;
const ALL = "all";

const SORT_LABEL_KEYS: Record<RequestSort, string> = {
  time: "time",
  status: "status",
  account: "account",
  api_key: "apiKey",
  model: "model",
  tokens: "tokens",
  credits: "credits",
  duration: "duration",
};

interface RequestsToolbarProps {
  searchable?: boolean;
  search?: string;
  status: StatusValue;
  onSearchChange?: (search: string) => void;
  onStatusChange: (status: StatusValue) => void;
  counts: RequestCounts | undefined;
  countsLoading: boolean;
  sort: RequestSort;
  sorts?: readonly RequestSort[];
  desc: boolean;
  onSortChange: (sort: RequestSort, desc: boolean) => void;
  pageSize: number;
  onPageSizeChange: (size: number) => void;
  shown?: number;
  onClear?: () => void;
}

export function RequestsToolbar({
  searchable = true,
  search = "",
  status,
  onSearchChange,
  onStatusChange,
  counts,
  countsLoading,
  sort,
  sorts = REQUEST_SORTS,
  desc,
  onSortChange,
  pageSize,
  onPageSizeChange,
  shown,
  onClear,
}: RequestsToolbarProps): JSX.Element {
  const { t, lang } = useT("requests");
  const { t: tc } = useT();
  const [text, setText] = useState(search);
  const rowRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useKeyShortcut(
    ["/"],
    (event) => {
      if (!inputRef.current) return;
      event.preventDefault();
      inputRef.current.focus();
      inputRef.current.select();
    },
    searchable,
  );
  const width = useElementWidth(rowRef);
  const latest = useLatest({ search, onSearchChange });

  const [seenSearch, setSeenSearch] = useState(search);
  if (search !== seenSearch) {
    setSeenSearch(search);
    if (text.trim() !== search) setText(search);
  }

  useEffect(() => {
    const trimmed = text.trim();
    if (trimmed === latest.current.search) return;
    const timer = setTimeout(() => latest.current.onSearchChange?.(trimmed), SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [text, latest]);

  const all = counts ? counts.success + counts.failed : undefined;
  const tabs: StatusTab<StatusTabValue>[] = [
    { value: ALL, label: t("allStatuses"), count: all, icon: ListChecksIcon },
    { value: "success", label: t("ok"), count: counts?.success, icon: CircleCheckIcon },
    { value: "failed", label: t("fail"), count: counts?.failed, icon: CircleXIcon },
    ...(searchable
      ? [
          {
            value: "refused" as const,
            label: t("refused"),
            count: counts?.refused,
            icon: HandIcon,
          },
        ]
      : []),
  ];
  const tabTotal = status ? counts?.[status] : all;
  const sortOptions = sorts.map((column) => ({
    value: column,
    label: t(SORT_LABEL_KEYS[column]),
  }));
  const refined = searchable && Boolean(search);
  const placeholder =
    width > 0 && width < SHORT_PLACEHOLDER_BELOW
      ? t("searchPlaceholderShort")
      : t("searchPlaceholder");

  return (
    <div className="flex min-w-0 flex-col gap-3" data-slot="requests-toolbar">
      <StatusTabs<StatusTabValue>
        label={t("statusFilter")}
        loading={countsLoading}
        onValueChange={(next) => {
          const value = next === ALL ? undefined : next;
          if (value !== status) onStatusChange(value);
        }}
        tabs={tabs}
        value={status ?? ALL}
      />

      <div className="min-w-0" ref={rowRef}>
        <FilterBar
          end={
            refined && (onClear || (shown !== undefined && tabTotal !== undefined)) ? (
              <>
                {onClear ? (
                  <Button
                    aria-label={tc("actions.clearFilters")}
                    onClick={onClear}
                    size="sm"
                    variant="ghost"
                  >
                    {t("filter.clear")}
                  </Button>
                ) : null}
                {shown !== undefined && tabTotal !== undefined ? (
                  <span
                    aria-live="polite"
                    className="whitespace-nowrap text-meta text-muted-foreground tabular-nums"
                  >
                    {t("filter.results", {
                      shown: formatNumber(shown, lang),
                      total: formatNumber(tabTotal, lang),
                    })}
                  </span>
                ) : null}
              </>
            ) : undefined
          }
          pageSize={
            <PageSizeSelect onChange={onPageSizeChange} options={PAGE_SIZES} value={pageSize} />
          }
          search={
            searchable ? (
              <InputGroup className="@5xl/filter-bar:w-96 @5xl/filter-bar:shrink-0">
                <InputGroupAddon>
                  <HugeiconsIcon icon={Search01Icon} aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  aria-keyshortcuts="/"
                  aria-label={t("search")}
                  autoComplete="off"
                  onChange={(event) => {
                    setText(event.currentTarget.value);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && text) {
                      event.preventDefault();
                      setText("");
                    }
                  }}
                  placeholder={placeholder}
                  ref={inputRef}
                  spellCheck={false}
                  type="search"
                  value={text}
                />
                <InputGroupAddon align="inline-end">
                  {text ? (
                    <Button
                      aria-label={t("clearSearch")}
                      onClick={() => {
                        setText("");
                        inputRef.current?.focus();
                      }}
                      size="icon-xs"
                      variant="quiet"
                    >
                      <HugeiconsIcon icon={XIcon} aria-hidden="true" />
                    </Button>
                  ) : (
                    <InfoHint className="gap-0" hint={t("searchHint")}>
                      <span className="sr-only">{t("searchHintLabel")}</span>
                    </InfoHint>
                  )}
                </InputGroupAddon>
              </InputGroup>
            ) : undefined
          }
        >
          <SortSelect
            defaultSortDesc={defaultSortDesc}
            desc={desc}
            onChange={(next, nextDesc) => {
              if (next) onSortChange(next, nextDesc);
            }}
            options={sortOptions}
            sort={sort}
          />
        </FilterBar>
      </div>
    </div>
  );
}
