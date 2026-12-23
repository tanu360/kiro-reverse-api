import {
  CircleCheckIcon,
  CircleSlashIcon,
  Search01Icon,
  TriangleAlertIcon,
  UsersIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type JSX, memo, type ReactNode, useMemo, useRef } from "react";
import {
  FilterBar,
  FilterTrigger,
  PageSizeSelect,
  SortSelect,
  type StatusTab,
  StatusTabs,
} from "@/components/shared/table-toolbar";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
} from "@/components/ui/menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useKeyShortcut } from "@/hooks/use-key-shortcut";
import type { AccountFilterOption, AccountsPage } from "@/lib/api/types";
import { formatNumber } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { useMaskText } from "@/lib/privacy";
import { ACCOUNT_SORTS, type AccountSort, type AccountStatus } from "@/routes/-search";
import {
  type AccountFilters,
  defaultSortDesc,
  FILTER_DIMENSIONS,
  type FilterDimension,
  filterOptions,
  STATUS_GROUPS,
  type StatusGroup,
  statusFilterGroup,
  statusGroup,
} from "./account-model";

type FilterSelectDimension = Exclude<FilterDimension, "status">;
const SELECT_DIMENSIONS: readonly FilterSelectDimension[] = [
  "plan",
  "auth",
  "region",
  "enabled",
  "tag",
];

const ALL = "all";

// Prefix keeps a tag named "all" from colliding with the All row.
const OPTION_PREFIX = "=";

function FilterSelect({
  label,
  options,
  value,
  total,
  masked = false,
  onValueChange,
}: {
  label: string;
  options: AccountFilterOption[];
  value: string | undefined;
  total: number;
  masked?: boolean;
  onValueChange: (value: string | undefined) => void;
}): JSX.Element {
  const { t, lang } = useT("accounts");
  const mask = useMaskText();
  const allLabel = t("filter.all");
  const show = (text: string) => {
    const label = masked ? mask(text) : text;
    return label.trim().toLowerCase() === allLabel.toLowerCase()
      ? t("filter.quoted", { value: label })
      : label;
  };
  const current =
    value === undefined
      ? allLabel
      : show(options.find((option) => option.value === value)?.label ?? value);
  return (
    <Menu>
      <FilterTrigger label={label} value={current} />
      <MenuPopup align="start">
        <MenuRadioGroup
          onValueChange={(next) => {
            onValueChange(next === ALL ? undefined : String(next).slice(OPTION_PREFIX.length));
          }}
          value={value === undefined ? ALL : OPTION_PREFIX + value}
        >
          <MenuRadioItem closeOnClick meta={formatNumber(total, lang)} value={ALL}>
            {t("filter.all")}
          </MenuRadioItem>
          <MenuSeparator />
          {options.map((option) => (
            <MenuRadioItem
              closeOnClick
              key={option.value}
              meta={formatNumber(option.count, lang)}
              value={OPTION_PREFIX + option.value}
            >
              {show(option.label)}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

type AccountTab = typeof ALL | StatusGroup;

interface AccountsToolbarProps {
  total: number;
  filterValues: AccountsPage["filters"] | undefined;
  filters: AccountFilters;
  onFiltersChange: (patch: Partial<AccountFilters>) => void;
  onClearFilters: () => void;
  shown: number;
  loading: boolean;
  sort: AccountSort | undefined;
  desc: boolean;
  onSortChange: (sort: AccountSort | undefined, desc: boolean) => void;
  tabActions?: ReactNode;
  pageSize?: number;
  pageSizeOptions?: readonly number[];
  onPageSizeChange?: (size: number) => void;
}

const STATUS_GROUP_ICON = {
  active: CircleCheckIcon,
  attention: TriangleAlertIcon,
  disabled: CircleSlashIcon,
} as const;

export const AccountsToolbar = memo(function AccountsToolbar({
  total,
  filterValues,
  filters,
  onFiltersChange,
  onClearFilters,
  shown,
  loading,
  sort,
  desc,
  onSortChange,
  tabActions,
  pageSize,
  pageSizeOptions,
  onPageSizeChange,
}: AccountsToolbarProps): JSX.Element {
  const { t, lang } = useT("accounts");
  const { t: tc } = useT();
  const searchRef = useRef<HTMLInputElement>(null);
  useKeyShortcut(["/"], (event) => {
    if (!searchRef.current) return;
    event.preventDefault();
    searchRef.current.focus();
    searchRef.current.select();
  });

  const options = useMemo(
    () =>
      Object.fromEntries(
        FILTER_DIMENSIONS.map((dimension) => [
          dimension,
          filterOptions(filterValues?.[dimension] ?? [], dimension, t),
        ]),
      ) as Record<FilterDimension, AccountFilterOption[]>,
    [filterValues, t],
  );

  const groupCounts = useMemo(() => {
    const counts: Record<StatusGroup, number> = { active: 0, attention: 0, disabled: 0 };
    for (const option of options.status) {
      counts[statusGroup(option.value as AccountStatus)] += option.count;
    }
    return counts;
  }, [options.status]);

  const tab: AccountTab = statusFilterGroup(filters.status) ?? ALL;
  const tabs: StatusTab<AccountTab>[] = [
    { value: ALL, label: t("filter.all"), count: total, icon: UsersIcon },
    ...STATUS_GROUPS.map((group) => ({
      value: group,
      label: t(group === "attention" ? "filter.attention" : `health.${group}`),
      count: groupCounts[group],
      icon: STATUS_GROUP_ICON[group],
    })),
  ];
  const sortOptions = ACCOUNT_SORTS.map((column) => ({
    value: column,
    label: t(`columns.${column}`),
  }));
  const issueOptions = options.status.filter(
    (option) => statusGroup(option.value as AccountStatus) === "attention",
  );
  const issue = tab === "attention" && filters.status !== "attention" ? filters.status : undefined;
  const showIssue = tab === "attention" && (issueOptions.length > 1 || issue !== undefined);

  const selectDimensions = SELECT_DIMENSIONS.filter(
    (dimension) =>
      options[dimension].length > (dimension === "tag" ? 0 : 1) || filters[dimension] !== undefined,
  );
  const refined =
    Boolean(filters.q) ||
    SELECT_DIMENSIONS.some((dimension) => filters[dimension] !== undefined) ||
    issue !== undefined;
  const showTabs = loading || total > 0 || filters.status !== undefined;
  const showSort = total > 1 || sort !== undefined;
  const pageSizeControl =
    pageSize !== undefined && pageSizeOptions?.length && onPageSizeChange ? (
      <PageSizeSelect onChange={onPageSizeChange} options={pageSizeOptions} value={pageSize} />
    ) : null;

  return (
    <div className="flex min-w-0 flex-col gap-3" data-slot="accounts-toolbar">
      {showTabs ? (
        <StatusTabs
          end={tabActions}
          label={t("filter.status")}
          loading={loading}
          onValueChange={(next) => {
            onFiltersChange({ status: next === ALL ? undefined : next });
          }}
          tabs={tabs}
          value={tab}
        />
      ) : null}

      <FilterBar
        end={
          !loading && refined ? (
            <>
              <Button
                aria-label={tc("actions.clearFilters")}
                onClick={onClearFilters}
                size="sm"
                variant="ghost"
              >
                {t("filter.clear")}
              </Button>
              <span
                aria-live="polite"
                className="whitespace-nowrap text-meta text-muted-foreground tabular-nums"
              >
                {t("filter.results", {
                  shown: formatNumber(shown, lang),
                  total: formatNumber(total, lang),
                })}
              </span>
            </>
          ) : undefined
        }
        pageSize={pageSizeControl ?? undefined}
        search={
          <InputGroup className="@5xl/filter-bar:w-64 @5xl/filter-bar:shrink-0">
            <InputGroupAddon>
              <HugeiconsIcon icon={Search01Icon} aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              aria-keyshortcuts="/"
              aria-label={t("filter.search")}
              autoComplete="off"
              onChange={(event) => {
                onFiltersChange({ q: event.target.value || undefined });
              }}
              placeholder={t("filter.searchPlaceholder")}
              ref={searchRef}
              type="search"
              value={filters.q ?? ""}
            />
          </InputGroup>
        }
      >
        {loading ? (
          <Skeleton className="h-8 w-40 sm:h-9 sm:pointer-coarse:h-10" />
        ) : (
          <>
            {showSort ? (
              <SortSelect
                defaultLabel={t("sort.default")}
                defaultSortDesc={defaultSortDesc}
                desc={desc}
                onChange={onSortChange}
                options={sortOptions}
                sort={sort}
              />
            ) : null}

            {showIssue ? (
              <FilterSelect
                label={t("filter.dim.issue")}
                onValueChange={(value) => {
                  onFiltersChange({
                    status: (value as AccountStatus | undefined) ?? "attention",
                  });
                }}
                options={issueOptions}
                total={groupCounts.attention}
                value={issue}
              />
            ) : null}

            {selectDimensions.map((dimension) => (
              <FilterSelect
                key={dimension}
                label={dimension === "tag" ? t("metadata.tagFilter") : t(`filter.dim.${dimension}`)}
                masked={dimension === "tag"}
                onValueChange={(value) => {
                  onFiltersChange({ [dimension]: value });
                }}
                options={options[dimension]}
                total={total}
                value={dimension === "tag" ? filters.tag?.toLowerCase() : filters[dimension]}
              />
            ))}
          </>
        )}
      </FilterBar>
    </div>
  );
});
