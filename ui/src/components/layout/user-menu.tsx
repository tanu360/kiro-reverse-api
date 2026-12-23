import {
  AlertCircleIcon,
  BookOpen01Icon,
  BubbleChatQuestionIcon,
  CheckIcon,
  EllipsisVerticalIcon,
  LogOutIcon,
  RefreshCwIcon,
  ServerStack01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type JSX, useCallback, useState } from "react";
import { AnimatedIcon } from "@/components/shared/animated-icon";
import { GithubLogo } from "@/components/shared/brand-logos";
import { ExternalLink } from "@/components/shared/external-link";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { SidebarMenuButton, useSidebar } from "@/components/ui/sidebar";
import { Spinner } from "@/components/ui/spinner";
import { statusQuery, versionQuery } from "@/lib/api/system";
import { signOut } from "@/lib/auth/session";
import { type TFunction, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { type UpdateCheckResult, useUpdateCheck } from "./update-check";
import { stripV } from "./update-dialog";

export const GITHUB_URL = "https://github.com/tanu360/kiro-reverse-api";

const HELP_LINKS: { id: string; label: string; href: string; icon: IconSvgElement }[] = [
  { id: "docs", label: "shell.help.docs", href: `${GITHUB_URL}#readme`, icon: BookOpen01Icon },
  {
    id: "issue",
    label: "shell.help.issue",
    href: `${GITHUB_URL}/issues`,
    icon: BubbleChatQuestionIcon,
  },
];

export function useSignOut(): () => Promise<void> {
  const navigate = useNavigate();
  return useCallback(async () => {
    await signOut();
    await navigate({ to: "/login" });
  }, [navigate]);
}

export function updateCheckRow(
  result: UpdateCheckResult | null,
  t: TFunction,
): { icon: IconSvgElement; label: string; tone?: string } {
  if (result === "upToDate") {
    return { icon: CheckIcon, label: t("shell.update.upToDate"), tone: "text-success-foreground" };
  }
  if (result === "failed") {
    return {
      icon: AlertCircleIcon,
      label: t("shell.update.checkFailed"),
      tone: "text-destructive-foreground",
    };
  }
  return { icon: RefreshCwIcon, label: t("shell.update.check") };
}

function UserMenuItems({ onNewerRelease }: { onNewerRelease: () => void }): JSX.Element {
  const { t } = useT();
  const { checking, checkNow, checkResult, latest } = useUpdateCheck();
  const check = updateCheckRow(checkResult, t);
  const handleSignOut = useSignOut();
  return (
    <>
      <MenuGroup>
        <MenuGroupLabel>{t("shell.admin")}</MenuGroupLabel>
        {latest ? null : (
          <MenuItem
            aria-busy={checking || undefined}
            closeOnClick={false}
            onClick={() => {
              checkNow(onNewerRelease);
            }}
          >
            {checking ? (
              <Spinner aria-hidden="true" />
            ) : (
              <AnimatedIcon
                icon={check.icon}
                aria-hidden="true"
                className={check.tone}
                playOnSwap={checkResult !== null}
              />
            )}
            {checkResult ? <span className="min-w-0 py-1.5">{check.label}</span> : check.label}
          </MenuItem>
        )}
        {HELP_LINKS.map((link) => (
          <MenuItem key={link.id} render={<ExternalLink href={link.href} rel="noopener" />}>
            <AnimatedIcon icon={link.icon} aria-hidden="true" />
            {t(link.label)}
          </MenuItem>
        ))}
        <MenuItem render={<ExternalLink href={GITHUB_URL} rel="noopener" />}>
          <GithubLogo className="size-4" />
          {t("shell.github")}
        </MenuItem>
      </MenuGroup>
      <MenuSeparator />
      <MenuItem onClick={() => void handleSignOut()}>
        <AnimatedIcon icon={LogOutIcon} aria-hidden="true" />
        {t("shell.signOut")}
      </MenuItem>
    </>
  );
}

export function UserMenu(): JSX.Element {
  return <SidebarUserMenu />;
}

function SidebarUserMenu(): JSX.Element {
  const { t } = useT();
  const { isMobile } = useSidebar();
  const { data } = useQuery(versionQuery());
  const version = data?.version ? stripV(data.version) : null;
  const { checking } = useUpdateCheck();
  const status = useQuery(statusQuery());
  const live = status.isError ? false : status.isSuccess ? true : null;
  const liveLabel = live === null ? null : t(live ? "shell.proxy.online" : "shell.proxy.offline");
  const [open, setOpen] = useState(false);
  return (
    <>
      <span className="sr-only" role="status">
        {checking ? t("shell.update.checking") : ""}
      </span>
      <Menu onOpenChange={setOpen} open={open}>
        <MenuTrigger
          render={
            <SidebarMenuButton
              aria-label={
                liveLabel ? t("shell.userMenuStatus", { status: liveLabel }) : t("shell.userMenu")
              }
              className="data-popup-open:bg-sidebar-row-active data-popup-open:text-sidebar-foreground"
              size="lg"
              tooltip={[t("shell.admin"), version, liveLabel].filter(Boolean).join(" · ")}
            />
          }
        >
          <span className="relative flex size-8 shrink-0 items-center justify-center text-sidebar-foreground">
            <HugeiconsIcon aria-hidden="true" className="size-5" icon={ServerStack01Icon} />
            {live === null ? null : (
              <span
                aria-hidden="true"
                className={cn(
                  "absolute inset-e-1 bottom-1 size-2.5 rounded-full ring-2 ring-sidebar",
                  live ? "bg-success" : "bg-destructive",
                )}
              />
            )}
          </span>
          <span className="grid flex-1 text-left text-sm/tight">
            <span className="truncate font-medium text-sidebar-foreground">{t("shell.admin")}</span>
            {version ? (
              <span className="truncate text-sidebar-muted-foreground text-xs">{version}</span>
            ) : null}
          </span>
          <AnimatedIcon icon={EllipsisVerticalIcon} aria-hidden="true" className="ms-auto size-4" />
        </MenuTrigger>
        <MenuPopup
          align="end"
          collisionPadding={isMobile ? 8 : undefined}
          side={isMobile ? "bottom" : "right"}
          sideOffset={isMobile ? 4 : 12}
        >
          <UserMenuItems
            onNewerRelease={() => {
              setOpen(false);
            }}
          />
        </MenuPopup>
      </Menu>
    </>
  );
}
