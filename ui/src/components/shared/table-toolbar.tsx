import { ArrowDown02Icon, ArrowUp02Icon, ChevronDownIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { type JSX, type ReactNode, useEffect, useRef } from "react";
import { Badge } from "@/components/ui/badge";
import { BUTTON_END_ICON, Button } from "@/components/ui/button";
import { Group, GroupSeparator, GroupText } from "@/components/ui/group";
import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import { selectTriggerIconClassName } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTab } from "@/components/ui/tabs";
import { prefersReducedMotion } from "@/hooks/use-prefers-reduced-motion";
import { formatNumber } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

// Important classes: the Group's sibling selectors outrank a plain utility.
const NARROW_BAR_LABEL = "@max-5xl/filter-bar:hidden";
const NARROW_BAR_BUTTON =
  "@max-5xl/filter-bar:rounded-s-lg! @max-5xl/filter-bar:border-s! @max-5xl/filter-bar:before:inset-s-0! @max-5xl/filter-bar:before:rounded-s-lg-inner!";

export function FilterBar({
  search,
  children,
  end,
  pageSize,
}: {
  search?: ReactNode;
  children?: ReactNode;
  end?: ReactNode;
  pageSize?: ReactNode;
}): JSX.Element {
  return (
    <div className="@container/filter-bar min-w-0" data-slot="filter-bar">
      <div className="flex min-w-0 flex-wrap items-center gap-2 @5xl/filter-bar:flex-nowrap">
        {search ? <div className="min-w-0 flex-1 @5xl/filter-bar:flex-none">{search}</div> : null}
        {pageSize ? (
          <div className="flex shrink-0 items-center @5xl/filter-bar:order-last">{pageSize}</div>
        ) : null}
        <div
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2",
            search ? "basis-full @5xl/filter-bar:basis-0" : "order-first",
          )}
        >
          {/* The -m-1/p-1 bleed keeps focus outlines unclipped by the scroller. */}
          <ScrollArea className="-m-1 size-auto min-w-0 flex-1" scrollFade>
            <div className="flex w-max items-center gap-2 p-1">{children}</div>
          </ScrollArea>
          {end ? <div className="flex shrink-0 items-center gap-2">{end}</div> : null}
        </div>
      </div>
    </div>
  );
}

export function FilterTrigger({
  label,
  value,
  after,
  compact = false,
}: {
  label: string;
  value: string;
  after?: ReactNode;
  compact?: boolean;
}): JSX.Element {
  const { t } = useT();
  return (
    <Group>
      <GroupText aria-hidden="true" className={cn(compact && NARROW_BAR_LABEL)}>
        {label}
      </GroupText>
      <GroupSeparator className={cn(compact && NARROW_BAR_LABEL)} />
      <MenuTrigger
        render={
          <Button
            aria-label={t("table.filterTrigger", { label, value })}
            className={cn(compact && NARROW_BAR_BUTTON)}
            variant="outline"
          />
        }
      >
        <span className="max-w-36 truncate">{value}</span>
        {after}
        <HugeiconsIcon
          aria-hidden="true"
          className={cn(selectTriggerIconClassName, BUTTON_END_ICON)}
          icon={ChevronDownIcon}
        />
      </MenuTrigger>
    </Group>
  );
}

const DEFAULT_SORT = "default";

export function SortSelect<S extends string>({
  options,
  sort,
  desc,
  onChange,
  defaultSortDesc,
  defaultLabel,
}: {
  options: readonly { value: S; label: string }[];
  sort: S | undefined;
  desc: boolean;
  onChange: (sort: S | undefined, desc: boolean) => void;
  defaultSortDesc: (sort: S) => boolean;
  defaultLabel?: string;
}): JSX.Element {
  const { t } = useT();
  const DirectionIcon = desc ? ArrowDown02Icon : ArrowUp02Icon;
  const current = options.find((option) => option.value === sort)?.label;
  return (
    <Menu>
      <FilterTrigger
        after={
          sort ? (
            <HugeiconsIcon icon={DirectionIcon} aria-hidden="true" className="size-3.5" />
          ) : null
        }
        label={t("table.sortBy")}
        value={current ?? defaultLabel ?? ""}
      />
      <MenuPopup align="start">
        <MenuRadioGroup
          onValueChange={(value) => {
            if (value === DEFAULT_SORT) {
              onChange(undefined, false);
              return;
            }
            const next = value as S;
            onChange(next, next === sort ? desc : defaultSortDesc(next));
          }}
          value={sort ?? DEFAULT_SORT}
        >
          {defaultLabel ? (
            <MenuRadioItem closeOnClick value={DEFAULT_SORT}>
              {defaultLabel}
            </MenuRadioItem>
          ) : null}
          {options.map((option) => (
            <MenuRadioItem closeOnClick key={option.value} value={option.value}>
              {option.label}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
        {sort ? (
          <>
            <MenuSeparator />
            <MenuRadioGroup
              onValueChange={(value) => {
                onChange(sort, value === "desc");
              }}
              value={desc ? "desc" : "asc"}
            >
              <MenuRadioItem closeOnClick value="asc">
                {t("table.sortAsc")}
              </MenuRadioItem>
              <MenuRadioItem closeOnClick value="desc">
                {t("table.sortDesc")}
              </MenuRadioItem>
            </MenuRadioGroup>
          </>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}

export function PageSizeSelect({
  value,
  options,
  onChange,
}: {
  value: number;
  options: readonly number[];
  onChange: (size: number) => void;
}): JSX.Element {
  const { t, lang } = useT();
  return (
    <Menu>
      <FilterTrigger compact label={t("table.rowsShort")} value={formatNumber(value, lang)} />
      <MenuPopup align="end">
        <MenuRadioGroup
          onValueChange={(next) => {
            onChange(Number(next));
          }}
          value={String(value)}
        >
          {options.map((size) => (
            <MenuRadioItem closeOnClick key={size} value={String(size)}>
              {formatNumber(size, lang)}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

const TAB_FADE_PX = 24;

function revealTab(tab: HTMLElement | null | undefined, smooth: boolean) {
  const viewport = tab?.closest<HTMLElement>(
    '[data-slot="scroll-area-viewport"], [data-slot="tabs-list-scroller"]',
  );
  if (!tab || !viewport) return;
  const box = viewport.getBoundingClientRect();
  const rect = tab.getBoundingClientRect();
  if (box.width === 0) return;
  const hidden = rect.left < box.left + TAB_FADE_PX || rect.right > box.right - TAB_FADE_PX;
  if (!hidden) return;
  const left = viewport.scrollLeft + rect.left + rect.width / 2 - (box.left + box.width / 2);
  const reduce = prefersReducedMotion();
  viewport.scrollTo({ left, behavior: smooth && !reduce ? "smooth" : "auto" });
}

function useSelectedTabInView(value: string, loading: boolean) {
  const listRef = useRef<HTMLDivElement>(null);
  const loadedRef = useRef(false);
  useEffect(() => {
    const smooth = loadedRef.current;
    if (!loading) loadedRef.current = true;
    const tabs = listRef.current?.querySelectorAll<HTMLElement>("[data-value]") ?? [];
    revealTab(
      Array.from(tabs).find((tab) => tab.dataset.value === value),
      smooth,
    );
  }, [value, loading]);
  useEffect(() => {
    const list = listRef.current;
    if (!list || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      revealTab(list.querySelector<HTMLElement>('[aria-selected="true"]'), false);
    });
    observer.observe(list);
    return () => {
      observer.disconnect();
    };
  }, []);
  return listRef;
}

export interface StatusTab<V extends string> {
  value: V;
  label: string;
  icon?: IconSvgElement;
  count?: number;
}

export function StatusTabs<V extends string>({
  label,
  tabs,
  value,
  loading,
  onValueChange,
  end,
}: {
  label: string;
  tabs: readonly StatusTab<V>[];
  value: V;
  loading: boolean;
  onValueChange: (value: V) => void;
  end?: ReactNode;
}): JSX.Element {
  const { lang } = useT();
  const listRef = useSelectedTabInView(value, loading);
  return (
    <div className="flex min-w-0 items-stretch">
      <Tabs
        className="min-w-0 flex-1"
        onValueChange={(next) => {
          onValueChange(next as V);
        }}
        value={value}
      >
        <TabsList aria-label={label} ref={listRef} variant="underline">
          {tabs.map((tab) => (
            <TabsTab data-value={tab.value} disabled={loading} key={tab.value} value={tab.value}>
              {tab.icon ? (
                <HugeiconsIcon aria-hidden="true" className="max-sm:hidden" icon={tab.icon} />
              ) : null}
              {tab.label}
              {loading ? (
                <Skeleton className="h-5 w-7" />
              ) : tab.count === undefined ? null : (
                <Badge
                  className="min-w-5"
                  size="sm"
                  tone={tab.value === value ? "primary" : "neutral"}
                >
                  {formatNumber(tab.count, lang)}
                </Badge>
              )}
            </TabsTab>
          ))}
        </TabsList>
      </Tabs>
      {end ? <div className="flex shrink-0 items-center border-b ps-2">{end}</div> : null}
    </div>
  );
}
