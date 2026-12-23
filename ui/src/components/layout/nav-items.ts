import {
  ArchiveIcon,
  LayoutDashboardIcon,
  ListChecksIcon,
  PlugIcon,
  SlidersHorizontalIcon,
  UsersIcon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import type { AccountStatusFilter, RequestsSearch } from "@/routes/-search";

export type NavView =
  | { id: string; labelKey: string; to: "/accounts"; status: AccountStatusFilter }
  | {
      id: string;
      labelKey: string;
      to: "/requests";
      status: NonNullable<RequestsSearch["status"]>;
    }
  | { id: string; labelKey: string; to: "/settings" | "/settings/server" | "/settings/security" };

export interface NavItem {
  id: "overview" | "accounts" | "requests" | "api" | "backups" | "settings";
  to: "/" | "/accounts" | "/requests" | "/api" | "/backups" | "/settings";
  icon: IconSvgElement;
  labelKey: string;
  group: "monitor" | "manage";
  views?: readonly NavView[];
}

export const NAV_ITEMS: readonly NavItem[] = [
  {
    id: "overview",
    to: "/",
    icon: LayoutDashboardIcon,
    labelKey: "nav.overview",
    group: "monitor",
  },
  {
    id: "requests",
    to: "/requests",
    icon: ListChecksIcon,
    labelKey: "nav.requests",
    group: "monitor",
    views: [
      { id: "ok", labelKey: "requests:ok", to: "/requests", status: "success" },
      { id: "fail", labelKey: "requests:fail", to: "/requests", status: "failed" },
      { id: "refused", labelKey: "requests:refused", to: "/requests", status: "refused" },
    ],
  },
  {
    id: "accounts",
    to: "/accounts",
    icon: UsersIcon,
    labelKey: "nav.accounts",
    group: "manage",
    views: [
      { id: "active", labelKey: "accounts:health.active", to: "/accounts", status: "active" },
      {
        id: "attention",
        labelKey: "accounts:filter.attention",
        to: "/accounts",
        status: "attention",
      },
      { id: "disabled", labelKey: "accounts:health.disabled", to: "/accounts", status: "disabled" },
    ],
  },
  {
    id: "settings",
    to: "/settings",
    icon: SlidersHorizontalIcon,
    labelKey: "nav.settings",
    group: "manage",
    views: [
      { id: "settings-requests", labelKey: "settings:pages.requests", to: "/settings" },
      { id: "settings-server", labelKey: "settings:pages.server", to: "/settings/server" },
      { id: "settings-security", labelKey: "settings:pages.security", to: "/settings/security" },
    ],
  },
  { id: "api", to: "/api", icon: PlugIcon, labelKey: "nav.api", group: "manage" },
  { id: "backups", to: "/backups", icon: ArchiveIcon, labelKey: "nav.backups", group: "manage" },
];

export const NAV_GROUPS: readonly NavItem["group"][] = ["monitor", "manage"];

function normalizePath(pathname: string): string {
  const trimmed = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return trimmed || "/";
}

export function activeNavItem(pathname: string): NavItem | undefined {
  const path = normalizePath(pathname);
  return NAV_ITEMS.find((item) =>
    item.to === "/" ? path === "/" : path === item.to || path.startsWith(`${item.to}/`),
  );
}

export function activeNavView(
  item: NavItem,
  status: unknown,
  pathname: string,
): NavView | undefined {
  const path = normalizePath(pathname);
  return item.views?.find((view) => ("status" in view ? view.status === status : view.to === path));
}
