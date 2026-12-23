import { Link } from "@tanstack/react-router";
import type { JSX } from "react";
import { AppIcon } from "@/components/shared/app-icon";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { useT } from "@/lib/i18n";
import { NavFooter } from "./nav-footer";
import { NavMain } from "./nav-main";
import { SidebarStage } from "./sidebar-stage";

export function AppSidebar(): JSX.Element {
  const { t } = useT();
  const { isMobile, setOpenMobile } = useSidebar();
  const appName = t("shell.appName");

  return (
    <Sidebar
      collapsible="icon"
      data-app-sidebar=""
      sheetDescription={t("shell.sheetDescription")}
      sheetTitle={t("shell.navigation")}
      variant="sidebar"
    >
      <SidebarStage />
      <SidebarHeader className="h-12 justify-center py-0">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              className="text-sidebar-foreground hover:bg-transparent active:bg-transparent"
              onClick={() => {
                if (isMobile) setOpenMobile(false);
              }}
              render={<Link to="/" />}
              tooltip={appName}
            >
              {/* max-w-none: the base img max-width would squeeze the icon in the collapsed rail. */}
              <AppIcon
                className="size-5 max-w-none shrink-0 rounded-sm group-data-[collapsible=icon]:-mx-0.5"
                size={20}
              />
              <span className="font-semibold text-base text-sidebar-foreground">{appName}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label={t("shell.navigation")}>
          <NavMain />
        </nav>
      </SidebarContent>
      <SidebarFooter>
        <NavFooter />
      </SidebarFooter>
    </Sidebar>
  );
}
