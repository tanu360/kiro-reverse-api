import {
  Search01Icon,
  ServerIcon,
  ShieldIcon,
  SlidersHorizontalIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import { useBlocker, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  type ComponentProps,
  type ComponentType,
  type JSX,
  type MouseEvent,
  type RefObject,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { ErrorState } from "@/components/shared/error-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusDot } from "@/components/shared/status-dot";
import { StatusTabs } from "@/components/shared/table-toolbar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { ProxyPoolCard } from "@/features/proxy-pool/proxy-pool-card";
import { useKeyShortcut } from "@/hooks/use-key-shortcut";
import { useMediaQuery } from "@/hooks/use-media-query";
import { prefersReducedMotion } from "@/hooks/use-prefers-reduced-motion";
import { accountHealthQuery } from "@/lib/api/account-health";
import { alertsQuery } from "@/lib/api/alerts";
import { metricsQuery } from "@/lib/api/metrics";
import { proxyPoolQuery } from "@/lib/api/proxy-pool";
import { responseHeadersQuery } from "@/lib/api/response-headers";
import { promptFilterQuery, proxyQuery, settingsQuery } from "@/lib/api/settings";
import { tunnelQuery } from "@/lib/api/tunnel";
import { twoFactorQuery } from "@/lib/api/two-factor";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { UnsavedChangesProvider, useIsDirty, useUnsavedChanges } from "./lib/unsaved";
import type { SettingsResult } from "./search/search";
import { PhoneSettingsSearch, SettingsSearch } from "./search/settings-search";
import { AdminPasswordCard } from "./sections/admin-password-card";
import { AlertsCard } from "./sections/alerts-card";
import { AutoContinueCard } from "./sections/auto-continue-card";
import { DangerZoneCard } from "./sections/danger-zone-card";
import { EndpointCard } from "./sections/endpoint-card";
import { ImageResizeCard } from "./sections/image-resize-card";
import { LogRetentionCard } from "./sections/log-retention-card";
import { MetricsCard } from "./sections/metrics-card";
import { ModelMappingsCard } from "./sections/model-mappings-card";
import { OutboundProxyCard } from "./sections/outbound-proxy-card";
import { PromptFilterCard } from "./sections/prompt-filter-card";
import { PublicLinkCard } from "./sections/public-link-card";
import { RefusalFallbackCard } from "./sections/refusal-fallback-card";
import { ResponseHeadersCard } from "./sections/response-headers-card";
import { RoutingCard } from "./sections/routing-card";
import {
  findSection,
  pageSections,
  SETTINGS_GROUP_PAGE,
  SETTINGS_GROUPS,
  SETTINGS_PAGE_PATH,
  SETTINGS_PAGES,
  type SectionId,
  type SettingsPageId,
  type SettingsSection,
} from "./sections/sections";
import { SelfHealCard } from "./sections/self-heal-card";
import { ServerLogCard } from "./sections/server-log-card";
import { StreamIntegrityCard } from "./sections/stream-integrity-card";
import { ThinkingCard } from "./sections/thinking-card";
import { ToolHistoryCard } from "./sections/tool-history-card";
import { TwoFactorCard } from "./sections/two-factor-card";
import { UpstreamCard } from "./sections/upstream-card";
import { UsageCard } from "./sections/usage-card";

const SECTION_CARDS: Record<SectionId, ComponentType> = {
  "settings-usage": UsageCard,
  "settings-stream-integrity": StreamIntegrityCard,
  "settings-routing": RoutingCard,
  "settings-auto-continue": AutoContinueCard,
  "settings-tool-history": ToolHistoryCard,
  "settings-image-resize": ImageResizeCard,
  "settings-thinking": ThinkingCard,
  "settings-model-mappings": ModelMappingsCard,
  "settings-refusal-fallback": RefusalFallbackCard,
  "settings-endpoint": EndpointCard,
  "settings-upstream": UpstreamCard,
  "settings-public-link": PublicLinkCard,
  "settings-outbound-proxy": OutboundProxyCard,
  "settings-proxy-pool": ProxyPoolCard,
  "settings-response-headers": ResponseHeadersCard,
  "settings-server-log": ServerLogCard,
  "settings-metrics": MetricsCard,
  "settings-admin-password": AdminPasswordCard,
  "settings-two-factor": TwoFactorCard,
  "settings-prompt-filter": PromptFilterCard,
  "settings-self-heal": SelfHealCard,
  "settings-alerts": AlertsCard,
  "settings-log-retention": LogRetentionCard,
  "settings-danger-zone": DangerZoneCard,
};

const SHARED_SETTINGS_PAGES: ReadonlySet<SettingsPageId> = new Set(["requests", "server"]);

// Sticky header is 48 px; below xl the sticky chip row adds about 56 px.
const SPY_OFFSET = 96;
const CHIP_ROW_HEIGHT = 56;

const GENERAL_ERROR_ID = "settings-general-error";

function isShown(element: HTMLElement): boolean {
  return !element.hidden;
}

function GeneralSettingsError(): JSX.Element | null {
  const { t } = useT("settings");
  const query = useQuery(settingsQuery());
  if (!query.isError) return null;
  return (
    <Card
      className="scroll-mt-20 outline-none max-xl:scroll-mt-30"
      id={GENERAL_ERROR_ID}
      tabIndex={-1}
    >
      <ErrorState
        compact
        error={query.error}
        onRetry={() => void query.refetch()}
        title={t("loadFailed")}
      />
    </Card>
  );
}

function sectionInView(offset: number, sections: readonly SettingsSection[]): SectionId {
  const root = document.documentElement;
  if (
    root.scrollHeight > window.innerHeight &&
    window.scrollY + window.innerHeight >= root.scrollHeight - 2
  ) {
    return sections[sections.length - 1].id;
  }
  let current: SectionId = sections[0].id;
  for (const section of sections) {
    const element = document.getElementById(section.id);
    if (!element || !isShown(element)) continue;
    if (element.getBoundingClientRect().top > offset) break;
    current = section.id;
  }
  return current;
}

function shownCard(id: SectionId): HTMLElement | null {
  const anchor = document.getElementById(id);
  return anchor && !isShown(anchor) ? document.getElementById(GENERAL_ERROR_ID) : anchor;
}

function focusInPlace(target: HTMLElement): void {
  if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
  target.focus({ preventScroll: true });
}

function cardHeading(id: SectionId, card: HTMLElement): HTMLElement {
  return document.getElementById(`${id}-title`) ?? card;
}

function goToSection(id: SectionId): void {
  const card = shownCard(id);
  if (!card) return;
  card.scrollIntoView({ block: "start" });
  focusInPlace(cardHeading(id, card));
}

function findRow(card: HTMLElement, title: string): HTMLElement | null {
  for (const row of card.querySelectorAll<HTMLElement>('[data-slot="settings-row"]')) {
    const heading = row.querySelector("[data-row-title]");
    if (heading?.textContent.trim() === title) return row;
  }
  return null;
}

function searchScroll(): ScrollBehavior {
  return prefersReducedMotion() ? "auto" : "smooth";
}

// Scroll once to the final spot: a smooth scroll to the card first would stop there.
function settingTop(card: HTMLElement, row: HTMLElement | null): number {
  const margin = Number.parseFloat(getComputedStyle(card).scrollMarginTop) || 0;
  let top = card.getBoundingClientRect().top + window.scrollY - margin;
  if (row) {
    const box = row.getBoundingClientRect();
    if (box.bottom + window.scrollY - top > window.innerHeight) {
      top = box.top + window.scrollY + box.height / 2 - window.innerHeight / 2;
    }
  }
  const end = document.documentElement.scrollHeight - window.innerHeight;
  return Math.round(Math.max(0, Math.min(top, end)));
}

const LOAD_WAIT_MS = 3000;

const HIGHLIGHT_MS = 2000;
let highlight: { card: HTMLElement; timer: number } | null = null;

function highlightCard(card: HTMLElement): void {
  if (highlight) {
    window.clearTimeout(highlight.timer);
    highlight.card.removeAttribute("data-highlighted");
  }
  card.setAttribute("data-highlighted", "");
  const timer = window.setTimeout(() => {
    card.removeAttribute("data-highlighted");
    highlight = null;
  }, HIGHLIGHT_MS);
  highlight = { card, timer };
}

function resultFocus(id: SectionId, card: HTMLElement, row: HTMLElement | null): HTMLElement {
  const title = row?.querySelector<HTMLElement>("[data-row-title]");
  if (title) return title;
  return card.id === id ? cardHeading(id, card) : card;
}

function goToSetting(id: SectionId, rowTitle: string | undefined): void {
  const card = shownCard(id);
  if (!card) return;
  const own = card.id === id;
  const row = own && rowTitle ? findRow(card, rowTitle) : null;
  window.scrollTo({ top: settingTop(card, row), behavior: searchScroll() });
  if (own) highlightCard(card);
  focusInPlace(resultFocus(id, card, row));
}

function hashSection(sections: readonly SettingsSection[]): SectionId | null {
  const section = findSection(window.location.hash);
  return section && sections.includes(section) ? section.id : null;
}

const SCROLL_KEYS = new Set([" ", "PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown"]);

const USER_SCROLL_MS = 800;

function isTextField(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

function useActiveSection(
  offset: number,
  sections: readonly SettingsSection[],
): [SectionId, (id: SectionId) => void] {
  const [linked] = useState(() => hashSection(sections));
  const [active, setActive] = useState<SectionId>(linked ?? sections[0].id);
  const pinned = useRef<SectionId | null>(linked);
  const userUntil = useRef(0);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      setActive(pinned.current ?? sectionInView(offset, sections));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const onScroll = () => {
      if (pinned.current && performance.now() < userUntil.current) pinned.current = null;
      schedule();
    };
    const userInput = () => {
      userUntil.current = performance.now() + USER_SCROLL_MS;
    };
    const onKey = (event: KeyboardEvent) => {
      if (SCROLL_KEYS.has(event.key) && !isTextField(event.target)) userInput();
    };
    const onFocus = (event: FocusEvent) => {
      const target = event.target;
      if (!pinned.current || !(target instanceof Element) || target.closest("nav")) return;
      if (document.getElementById(pinned.current)?.contains(target)) return;
      pinned.current = null;
      schedule();
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("wheel", userInput, { passive: true });
    window.addEventListener("touchmove", userInput, { passive: true });
    window.addEventListener("keydown", onKey);
    window.addEventListener("focusin", onFocus);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("wheel", userInput);
      window.removeEventListener("touchmove", userInput);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("focusin", onFocus);
    };
  }, [offset, sections]);

  // A chip tap can follow a touch on the chip row; that must not count as the reader scrolling.
  const pin = useCallback((id: SectionId) => {
    pinned.current = id;
    userUntil.current = 0;
    setActive(id);
  }, []);
  return [active, pin];
}

const CHIP_CLASS =
  "inline-flex min-h-8 items-center gap-2 whitespace-nowrap rounded-full border border-border bg-card px-3 font-medium text-muted-foreground text-sm transition-colors hover:bg-accent hover:text-foreground focus-outline aria-current:border-border-strong aria-current:bg-surface-2 aria-current:text-foreground sm:min-h-9 sm:pointer-coarse:min-h-10 [&_svg]:size-4 [&_svg]:shrink-0 max-sm:border-border-subtle max-sm:aria-current:border-border";
const DANGER_CHIP_CLASS =
  "text-destructive-foreground hover:bg-error-surface hover:text-destructive-foreground aria-current:border-destructive/32 aria-current:bg-error-surface aria-current:text-destructive-foreground max-sm:aria-current:border-destructive/24";

interface NavEntry {
  id: SectionId;
  label: string;
  icon: SettingsSection["icon"];
  current: boolean;
  dirty: boolean;
  on: boolean | undefined;
  danger: boolean;
}

function SectionLink({ children, ...props }: ComponentProps<"a">): JSX.Element {
  return <a {...props}>{children}</a>;
}

function WideNavLink({
  entry,
  onClick,
}: {
  entry: NavEntry;
  onClick: (event: MouseEvent<HTMLAnchorElement>, id: SectionId) => void;
}): JSX.Element {
  const label = useRef<HTMLSpanElement | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <Tooltip
      onOpenChange={(next) => {
        const element = label.current;
        setOpen(next && element !== null && element.scrollWidth > element.clientWidth);
      }}
      open={open}
    >
      <SidebarMenuButton
        isActive={entry.current}
        render={
          <TooltipTrigger
            render={
              <SectionLink
                aria-current={entry.current ? "true" : undefined}
                href={`#${entry.id}`}
                onClick={(event) => {
                  onClick(event, entry.id);
                }}
              />
            }
          />
        }
        variant={entry.danger ? "destructive" : "default"}
      >
        <HugeiconsIcon aria-hidden="true" icon={entry.icon} />
        <span className="block min-w-0 flex-1 truncate" ref={label}>
          {entry.label}
        </span>
        {entry.dirty ? <DirtyMark /> : null}
        {entry.on ? (
          <span className="flex shrink-0">
            <OnBadge />
          </span>
        ) : null}
      </SidebarMenuButton>
      <TooltipPopup>{entry.label}</TooltipPopup>
    </Tooltip>
  );
}

function OnBadge(): JSX.Element {
  const { t } = useT("settings");
  return (
    <Badge
      aria-hidden="true"
      className="[--badge-bg:var(--pill-success-bg-solid)]"
      dot
      size="sm"
      tone="success"
    >
      {t("stateOn")}
    </Badge>
  );
}

function DirtyMark(): JSX.Element {
  const { t } = useT("settings");
  return (
    <>
      <StatusDot size="sm" tone="warning" />
      <span className="sr-only">{t("unsavedMark")}</span>
    </>
  );
}

function SectionNav({
  wide,
  page,
  sections,
  active,
  pin,
}: {
  wide: boolean;
  page: SettingsPageId;
  sections: readonly SettingsSection[];
  active: SectionId;
  pin: (id: SectionId) => void;
}): JSX.Element {
  const { t } = useT("settings");
  const unsaved = useUnsavedChanges();
  const onRequests = page === "requests";
  const onServer = page === "server";
  const settings = useQuery({ ...settingsQuery(), enabled: onRequests }).data;
  const proxy = useQuery({ ...proxyQuery(), enabled: onServer }).data;
  const proxyPool = useQuery({ ...proxyPoolQuery(), enabled: onServer }).data;
  const onSecurity = page === "security";
  const health = useQuery({ ...accountHealthQuery(), enabled: onSecurity }).data;
  const alerts = useQuery({ ...alertsQuery(), enabled: onSecurity }).data;
  const headers = useQuery({ ...responseHeadersQuery(), enabled: onServer }).data;
  const promptFilter = useQuery({ ...promptFilterQuery(), enabled: onSecurity }).data;
  const twoFactor = useQuery({ ...twoFactorQuery(), enabled: onSecurity }).data;
  const metrics = useQuery({ ...metricsQuery(), enabled: onServer }).data;
  const tunnel = useQuery({ ...tunnelQuery(), enabled: onServer }).data;
  const switchState: Partial<Record<SectionId, boolean | undefined>> = {
    "settings-usage": settings?.allowOverUsage,
    "settings-stream-integrity": settings
      ? settings.lenientStreamIntegrity || settings.stopRepetition
      : undefined,
    "settings-auto-continue": settings?.autoContinue,
    "settings-tool-history": settings?.structuredToolHistory,
    "settings-refusal-fallback": settings ? settings.refusalFallbackModel !== "" : undefined,
    "settings-image-resize": settings ? settings.imageResize : undefined,
    "settings-outbound-proxy": proxy ? Boolean(proxy.proxyURL) : undefined,
    "settings-proxy-pool": proxyPool ? proxyPool.mode === "on" : undefined,
    "settings-self-heal": health?.enabled,
    "settings-two-factor": twoFactor?.enabled,
    "settings-metrics": metrics?.enabled,
    "settings-public-link": tunnel?.enabled,
    "settings-alerts": alerts ? alerts.channels.some((channel) => channel.enabled) : undefined,
    "settings-response-headers": headers
      ? headers.headers.some((header) => header.enabled)
      : undefined,
    "settings-prompt-filter": promptFilter
      ? promptFilter.filterClaudeCode ||
        promptFilter.filterStripBoundaries ||
        promptFilter.filterEnvNoise ||
        promptFilter.rules.some((rule) => rule.enabled)
      : undefined,
  };
  const listRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const row = listRef.current;
    const list = row?.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');
    if (!row || !list) return;
    const reveal = () => {
      const chip = row.querySelector<HTMLElement>(`a[href="#${active}"]`);
      if (!chip || list.scrollWidth <= list.clientWidth) return;
      const listBox = list.getBoundingClientRect();
      const chipBox = chip.getBoundingClientRect();
      if (chipBox.left < listBox.left) list.scrollLeft -= listBox.left - chipBox.left + 32;
      else if (chipBox.right > listBox.right) list.scrollLeft += chipBox.right - listBox.right + 32;
    };
    reveal();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(reveal);
    observer.observe(row);
    return () => {
      observer.disconnect();
    };
  }, [active]);

  const onClick = (event: MouseEvent<HTMLAnchorElement>, id: SectionId) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    pin(id);
    goToSection(id);
  };

  const groups = SETTINGS_GROUPS.filter((group) => SETTINGS_GROUP_PAGE[group] === page).map(
    (group) => ({
      group,
      labelId: `settings-nav-${group}`,
      entries: sections
        .filter((section) => section.group === group)
        .map(
          (section): NavEntry => ({
            id: section.id,
            label: t("navKey" in section ? section.navKey : section.titleKey),
            icon: section.icon,
            current: section.id === active,
            dirty: unsaved?.dirty.has(section.id) ?? false,
            on: switchState[section.id],
            danger: "tone" in section,
          }),
        ),
    }),
  );

  if (wide) {
    return (
      <nav aria-label={t("sections")} className="sticky top-20 flex flex-col gap-4 self-start">
        {groups.map(({ group, labelId, entries }) => (
          <SidebarGroup className="p-0" key={group}>
            <SidebarGroupLabel id={labelId}>{t(`groups.${group}`)}</SidebarGroupLabel>
            <SidebarMenu aria-labelledby={labelId}>
              {entries.map((entry) => (
                <SidebarMenuItem key={entry.id}>
                  <WideNavLink entry={entry} onClick={onClick} />
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroup>
        ))}
      </nav>
    );
  }

  return (
    <nav
      aria-label={t("sections")}
      className="sticky top-12 z-30 -mx-4 bg-background pt-1 after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-4 after:bg-linear-to-b after:from-background md:-mx-6"
    >
      <ScrollArea className="h-auto" clampContentMinWidth={false} scrollFade>
        {/* The vertical padding sits inside the scroller so chip focus rings are not clipped. */}
        <div className="flex w-max gap-2 px-4 py-1 md:px-6" ref={listRef}>
          {groups.map(({ group, labelId, entries }) => (
            <div className="flex shrink-0" key={group}>
              <p className="sr-only" id={labelId}>
                {t(`groups.${group}`)}
              </p>
              <ul aria-labelledby={labelId} className="flex gap-2">
                {entries.map((entry) => (
                  <li className="shrink-0" key={entry.id}>
                    <a
                      aria-current={entry.current ? "true" : undefined}
                      className={cn(CHIP_CLASS, entry.danger && DANGER_CHIP_CLASS)}
                      href={`#${entry.id}`}
                      onClick={(event) => {
                        onClick(event, entry.id);
                      }}
                    >
                      <HugeiconsIcon aria-hidden="true" icon={entry.icon} />
                      {entry.label}
                      {entry.dirty ? <DirtyMark /> : null}
                      {entry.on ? <OnBadge /> : null}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </ScrollArea>
    </nav>
  );
}

function useLeaveGuard(): void {
  const { t } = useT("settings");
  const confirm = useConfirm();
  // Do not subscribe to the dirty set: this hook runs in the component that renders every card.
  const isDirty = useIsDirty();
  useBlocker({
    shouldBlockFn: async ({ current, next }) => {
      // Sign-out and an expired session must always be allowed to leave.
      if (!isDirty() || current.pathname === next.pathname) return false;
      if (/\/(login|setup)\/?$/.test(next.pathname)) return false;
      const discard = await confirm({
        title: t("discardTitle"),
        description: t("discardBody"),
        confirmLabel: t("discardAction"),
        cancelLabel: t("keepEditing"),
        variant: "danger",
      });
      return !discard;
    },
    enableBeforeUnload: isDirty,
  });
}

// Watch the whole column: a form-wrapped card's parent never grows while cards above load.
function useHashLanding(
  columnRef: RefObject<HTMLDivElement | null>,
  sections: readonly SettingsSection[],
  search: { row?: string } | undefined,
): void {
  const { t } = useT("settings");
  const rowTitle = useEffectEvent((key: string) => t(key));
  const searched = search !== undefined;
  const rowKey = search?.row;
  useEffect(() => {
    const id = hashSection(sections);
    const column = columnRef.current;
    if (!id || !column) return;
    if (typeof ResizeObserver === "undefined") return;
    let landed: Element | null = null;
    let onRow = false;
    let tinted = false;
    let scrolledTo: number | null = null;
    const behavior = searched ? searchScroll() : "auto";
    const loadedBy = performance.now() + LOAD_WAIT_MS;
    const land = () => {
      const loading = column.querySelector("[data-section-loading]") !== null;
      if (searched && loading && performance.now() < loadedBy) return;
      const card = shownCard(id);
      if (!card) return;
      const own = card.id === id;
      const row = own && rowKey ? findRow(card, rowTitle(rowKey)) : null;
      const top = settingTop(card, row);
      if (top !== scrolledTo) {
        scrolledTo = top;
        window.scrollTo({ top, behavior });
      }
      if (!searched) return;
      if (own && !tinted) {
        tinted = true;
        highlightCard(card);
      }
      if (onRow || (landed && document.activeElement !== landed)) return;
      focusInPlace(resultFocus(id, card, row));
      onRow = row !== null;
      landed = document.activeElement;
    };
    const observer = new ResizeObserver(land);
    const events = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
    const stop = () => {
      observer.disconnect();
      window.clearTimeout(timer);
      window.clearTimeout(waited);
      for (const type of events) window.removeEventListener(type, stop);
    };
    const timer = window.setTimeout(stop, 5000);
    const waited = searched ? window.setTimeout(land, LOAD_WAIT_MS) : undefined;
    for (const type of events) window.addEventListener(type, stop, { passive: true });
    observer.observe(column);
    return stop;
  }, [columnRef, sections, searched, rowKey]);
}

function PageTabs({
  page,
  onSelect,
}: {
  page: SettingsPageId;
  onSelect: (result: SettingsResult, query: string) => void;
}): JSX.Element {
  const { t } = useT("settings");
  const navigate = useNavigate();
  const phone = !useMediaQuery("sm");
  const arrived = useRouterState({ select: (state) => state.location.state.settingsSearch });
  const [query, setQuery] = useState(() => arrived?.query ?? "");
  const [searching, setSearching] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  useKeyShortcut(["/"], (event) => {
    event.preventDefault();
    if (phone && !searching) {
      setSearching(true);
      return;
    }
    inputRef.current?.focus();
    inputRef.current?.select();
  });
  const select = (result: SettingsResult) => {
    if (phone)
      flushSync(() => {
        setSearching(false);
      });
    onSelect(result, query);
  };

  if (phone && searching) {
    return (
      <PhoneSettingsSearch
        inputRef={inputRef}
        onCancel={() => {
          setQuery("");
          flushSync(() => {
            setSearching(false);
          });
          searchButtonRef.current?.focus();
        }}
        onQueryChange={setQuery}
        onSelect={select}
        query={query}
      />
    );
  }
  return (
    <StatusTabs
      end={
        phone ? (
          <Button
            aria-keyshortcuts="/"
            aria-label={t("search.label")}
            onClick={() => {
              setSearching(true);
            }}
            ref={searchButtonRef}
            size="icon"
            variant="quiet"
          >
            <HugeiconsIcon icon={Search01Icon} aria-hidden="true" />
          </Button>
        ) : (
          <SettingsSearch
            inputRef={inputRef}
            onQueryChange={setQuery}
            onSelect={select}
            query={query}
            variant="field"
          />
        )
      }
      label={t("pages.label")}
      loading={false}
      onValueChange={(next) => void navigate({ to: SETTINGS_PAGE_PATH[next] })}
      tabs={SETTINGS_PAGES.map((id) => ({
        value: id,
        label: t(`pages.${id}`),
        icon: SETTINGS_PAGE_ICON[id],
      }))}
      value={page}
    />
  );
}

const SETTINGS_PAGE_ICON = {
  requests: SlidersHorizontalIcon,
  server: ServerIcon,
  security: ShieldIcon,
} as const satisfies Record<SettingsPageId, unknown>;

function SettingsContent({ page }: { page: SettingsPageId }): JSX.Element {
  const { t } = useT("settings");
  const navigate = useNavigate();
  useLeaveGuard();
  const sections = pageSections(page);
  const columnRef = useRef<HTMLDivElement>(null);
  const landing = useRouterState({ select: (state) => state.location.state.settingsSearch });
  useHashLanding(columnRef, sections, landing);
  const wide = useMediaQuery("xl");
  const [active, pin] = useActiveSection(
    wide ? SPY_OFFSET : SPY_OFFSET + CHIP_ROW_HEIGHT,
    sections,
  );
  // Memoised so the scroll spy re-renders only the nav; re-rendering cards drops scroll frames.
  const cards = useMemo(
    () =>
      sections.map((section) => {
        const SectionCard = SECTION_CARDS[section.id];
        return <SectionCard key={section.id} />;
      }),
    [sections],
  );
  const openResult = (result: SettingsResult, query: string) => {
    const id = result.section.id;
    if (result.page !== page) {
      void navigate({
        to: SETTINGS_PAGE_PATH[result.page],
        hash: id,
        // The router's own hash jump would override the row scroll done by useHashLanding.
        hashScrollIntoView: false,
        state: { settingsSearch: { query, row: result.rowKey } },
      });
      return;
    }
    pin(id);
    goToSetting(id, result.rowKey ? t(result.rowKey) : undefined);
  };
  return (
    <div className="flex min-w-0 flex-col gap-4 md:gap-6">
      <PageHeader description={t("description")} title={t("title")} />
      <PageTabs onSelect={openResult} page={page} />
      <div className="flex min-w-0 flex-col gap-4 xl:grid xl:grid-cols-[13.5rem_minmax(0,1fr)] xl:gap-10">
        <SectionNav active={active} page={page} pin={pin} sections={sections} wide={wide} />
        <div
          className="flex min-w-0 max-w-5xl flex-col gap-4 md:gap-6 2xl:max-w-6xl"
          ref={columnRef}
        >
          {SHARED_SETTINGS_PAGES.has(page) ? <GeneralSettingsError /> : null}
          {cards}
        </div>
      </div>
    </div>
  );
}

export function SettingsPage({ page }: { page: SettingsPageId }): JSX.Element {
  return (
    <UnsavedChangesProvider>
      <SettingsContent page={page} />
    </UnsavedChangesProvider>
  );
}
