import { ArrowRight02Icon, InformationCircleIcon, XIcon } from "@hugeicons/core-free-icons";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { type JSX, useEffect, useSyncExternalStore } from "react";
import { NoticeIconButton, NoticeLine } from "@/components/shared/notice-line";
import { SECTION_ID, sectionPagePath } from "@/features/settings/sections/sections";
import { subscribeSession } from "@/lib/auth/session";
import { useT } from "@/lib/i18n";

let shown = false;
const listeners = new Set<() => void>();

function setShown(next: boolean): void {
  if (shown === next) return;
  shown = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function isSettingsPath(pathname: string): boolean {
  return pathname === "/settings" || pathname.startsWith("/settings/");
}

export function showChangePasswordNotice(): void {
  setShown(true);
  const stop = subscribeSession((session) => {
    if (session) return;
    setShown(false);
    stop();
  });
}

export function ChangePasswordNotice(): JSX.Element | null {
  const { t } = useT("auth");
  const { t: tc } = useT();
  const navigate = useNavigate();
  const visible = useSyncExternalStore(subscribe, () => shown);
  const onSettings = useRouterState({
    select: (state) => isSettingsPath(state.location.pathname),
  });

  useEffect(() => {
    if (onSettings && visible) setShown(false);
  }, [onSettings, visible]);

  if (!visible || onSettings) return null;
  return (
    <NoticeLine
      actions={
        <>
          <NoticeIconButton
            icon={ArrowRight02Icon}
            label={t("openSettings")}
            onClick={() =>
              void navigate({
                to: sectionPagePath(SECTION_ID.adminPassword),
                hash: SECTION_ID.adminPassword,
              })
            }
          />
          <NoticeIconButton
            icon={XIcon}
            label={tc("actions.close")}
            onClick={() => {
              setShown(false);
              document.getElementById("main")?.focus();
            }}
          />
        </>
      }
      data-slot="change-password-notice"
      icon={InformationCircleIcon}
      role="status"
      variant="info"
    >
      {t("changePasswordHint")}
    </NoticeLine>
  );
}
