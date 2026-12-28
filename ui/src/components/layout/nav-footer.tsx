import { ArrowRight02Icon, Notification01Icon } from "@hugeicons/core-free-icons";
import type { JSX } from "react";
import { AnimatedIcon } from "@/components/shared/animated-icon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { type TFunction, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  type SelfUpdate,
  UpdateStatusButton,
  UpdateStatusIcon,
  updateButtonAction,
} from "./self-update";
import { UpdateDot, useUpdateCheck } from "./update-check";
import { parseChangelog, releaseNotes, stripV } from "./update-dialog";
import { UserMenu } from "./user-menu";

function eyebrow(update: SelfUpdate | null, t: TFunction): { text: string; dot: string } {
  switch (update?.phase) {
    case "starting":
    case "downloading":
      return {
        text:
          update.status?.progress === undefined
            ? t("shell.update.downloading")
            : t("shell.update.statusDownloading", { percent: update.status.progress }),
        dot: "bg-primary",
      };
    case "ready":
      return { text: t("shell.update.readyTitle"), dot: "bg-success" };
    case "restarting":
      return { text: t("shell.update.restarting"), dot: "bg-primary" };
    case "error":
      return { text: t("shell.update.statusFailed"), dot: "bg-destructive" };
    default:
      return { text: t("shell.update.eyebrow"), dot: "bg-warning" };
  }
}

function UpdateNotice(): JSX.Element | null {
  const { t, lang } = useT();
  const { latest, openDialog, selfUpdate } = useUpdateCheck();
  if (!latest) return null;
  const version = stripV(latest.version);
  const self = selfUpdate.available ? selfUpdate : null;
  const action = self ? updateButtonAction(self, t) : null;
  const label = action?.label ?? t("shell.update.available", { latest: version });
  const headline = parseChangelog(releaseNotes(latest, lang)).at(0)?.text;
  const status = eyebrow(self, t);
  const failure = self?.phase === "error" ? self.error : undefined;
  return (
    <>
      <Card
        className="group-data-[collapsible=icon]:hidden"
        data-slot="sidebar-update-card"
        size="sm"
      >
        <p className="flex items-center gap-1.5 font-medium text-meta text-muted-foreground tabular-nums">
          <span aria-hidden="true" className={cn("size-1.5 rounded-full", status.dot)} />
          {status.text}
        </p>
        <div className="flex flex-col gap-1">
          <p className="font-medium text-foreground text-sm">
            {t("shell.update.cardTitle", { latest: version })}
          </p>
          {failure ? (
            <p className="wrap-break-word text-destructive-foreground text-meta">{failure}</p>
          ) : (
            <p className="line-clamp-2 text-meta text-muted-foreground">
              {headline ?? t("shell.update.newVersionMessage")}
            </p>
          )}
        </div>
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm">
            <Button
              onClick={() => {
                openDialog();
              }}
              variant="link-action"
            >
              {t("shell.update.whatsNew")}
              <AnimatedIcon icon={ArrowRight02Icon} aria-hidden="true" />
            </Button>
          </p>
          {self ? <UpdateStatusButton className="-my-1 -me-1" update={self} /> : null}
        </div>
      </Card>
      <SidebarMenu className="hidden group-data-[collapsible=icon]:flex">
        <SidebarMenuItem>
          <SidebarMenuButton
            data-slot="sidebar-notifications"
            onClick={
              action?.run ??
              (() => {
                openDialog();
              })
            }
            tooltip={label}
          >
            <span className="relative flex shrink-0 text-(--sidebar-icon-color) in-[[data-slot=sidebar-menu-button]:hover]:text-sidebar-foreground">
              {self ? (
                <span className="-m-2 grid size-8 place-items-center">
                  <UpdateStatusIcon phase={self.phase} progress={self.status?.progress} />
                </span>
              ) : (
                <>
                  <AnimatedIcon icon={Notification01Icon} aria-hidden="true" className="size-4" />
                  <UpdateDot className="-top-0.5 -right-0.5" />
                </>
              )}
            </span>
            <span>{label}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    </>
  );
}

export function NavFooter(): JSX.Element {
  return (
    <>
      <UpdateNotice />
      <SidebarMenu>
        <SidebarMenuItem>
          <UserMenu />
        </SidebarMenuItem>
      </SidebarMenu>
    </>
  );
}
