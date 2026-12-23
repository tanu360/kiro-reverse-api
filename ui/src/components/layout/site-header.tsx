import { Link, useRouterState } from "@tanstack/react-router";
import type { JSX } from "react";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { ICON_BUTTON_PULL } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger, useSidebar } from "@/components/ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { CommandMenuProvider, CommandMenuTrigger } from "./command-menu";
import { LanguageSwitch } from "./language-switch";
import { activeNavItem, activeNavView, type NavItem, type NavView } from "./nav-items";
import { PrivacyToggle } from "./privacy-toggle";
import { ThemeSwitch } from "./theme-switch";
import { UpdateDot, useUpdateCheck } from "./update-check";

export function SiteHeader(): JSX.Element {
  const { t } = useT();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const status = useRouterState({
    select: (state) => (state.location.search as { status?: unknown }).status,
  });
  const active = activeNavItem(pathname);
  const view = active ? activeNavView(active, status, pathname) : undefined;
  const toggleLabel = t("shell.toggleSidebar");
  const { isMobile } = useSidebar();
  const { latest } = useUpdateCheck();

  return (
    <header
      className="sticky top-0 z-40 flex h-12 shrink-0 items-center border-b bg-background"
      data-slot="site-header"
    >
      <CommandMenuProvider>
        <div className="mx-auto grid w-full min-w-0 max-w-screen-2xl grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-4 sm:grid-cols-[minmax(max-content,1fr)_minmax(0,20rem)_minmax(max-content,1fr)] md:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <span className={cn("relative flex shrink-0", ICON_BUTTON_PULL.icon.start)}>
              <Tooltip>
                <TooltipTrigger render={<SidebarTrigger aria-label={toggleLabel} />} />
                <TooltipPopup>{toggleLabel}</TooltipPopup>
              </Tooltip>
              {isMobile && latest ? (
                <UpdateDot className="pointer-events-none top-1/2 left-1/2 -mt-2.5 ml-0.5" />
              ) : null}
            </span>
            <Separator
              className="-ms-1 me-1 h-4 self-center max-sm:hidden"
              orientation="vertical"
            />
            {active ? <PageTrail item={active} view={view} /> : null}
          </div>
          <div className="hidden min-w-0 justify-center sm:flex">
            <CommandMenuTrigger />
          </div>
          <div
            className={cn(
              "flex shrink-0 items-center justify-end gap-0.5 sm:gap-1",
              ICON_BUTTON_PULL.icon.end,
            )}
          >
            <CommandMenuTrigger className="sm:hidden" variant="icon" />
            <PrivacyToggle />
            <LanguageSwitch className="max-sm:hidden" />
            <ThemeSwitch variant="menu" />
          </div>
        </div>
      </CommandMenuProvider>
    </header>
  );
}

function PageTrail({ item, view }: { item: NavItem; view: NavView | undefined }): JSX.Element {
  const { t } = useT();
  const page = t(item.labelKey);
  return (
    <Breadcrumb className="min-w-0">
      <BreadcrumbList className="flex-nowrap">
        <BreadcrumbItem className="shrink-0 max-xl:hidden">
          {t(`nav.group.${item.group}`)}
        </BreadcrumbItem>
        <BreadcrumbSeparator className="max-xl:hidden">/</BreadcrumbSeparator>
        {view ? (
          <>
            <BreadcrumbItem className="shrink-0 max-xl:hidden">
              <BreadcrumbLink render={<Link to={item.to} />}>{page}</BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator className="max-xl:hidden">/</BreadcrumbSeparator>
          </>
        ) : null}
        <BreadcrumbItem className="min-w-0">
          <BreadcrumbPage className="truncate font-medium" data-slot="page-title">
            {view ? t(view.labelKey) : page}
          </BreadcrumbPage>
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  );
}
