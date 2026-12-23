import { Alert02Icon, ArrowRight02Icon, XIcon } from "@hugeicons/core-free-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { type JSX, useState } from "react";
import { NoticeIconButton, NoticeLine } from "@/components/shared/notice-line";
import { announce } from "@/lib/announce";
import { accountHealthQuery } from "@/lib/api/account-health";
import { queryKeys } from "@/lib/api/query-keys";
import { useAdminEvent } from "@/lib/events/admin-events";
import { useT } from "@/lib/i18n";
import { SECTION_ID, sectionPagePath } from "./sections/sections";

const SELF_HEAL_PATH = sectionPagePath(SECTION_ID.selfHeal);

export function AccountHealNotices(): JSX.Element | null {
  const { t } = useT("settings");
  const { t: tc } = useT();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [halted, setHalted] = useState(false);
  const onSelfHealPage = useRouterState({
    select: (state) => state.location.pathname.replace(/\/+$/, "") === SELF_HEAL_PATH,
  });

  useAdminEvent("account_heal", (event) => {
    for (const queryKey of [queryKeys.settings.all, queryKeys.accounts.list(), queryKeys.status]) {
      void queryClient.invalidateQueries({ queryKey });
    }
    const [kind, value] = (event.payload ?? "").split(":");
    const count = Number(value);
    switch (kind) {
      case "healed":
        if (Number.isInteger(count) && count > 0) {
          announce(t("selfHeal.healedCount", { count }));
        }
        break;
      case "halted":
        setHalted(true);
        break;
      case "recovered":
      case "resumed":
        setHalted(false);
        break;
    }
  });

  const health = useQuery({ ...accountHealthQuery(), enabled: halted });
  if (!halted || onSelfHealPage || health.data?.enabled === false) return null;
  return (
    <NoticeLine
      actions={
        <>
          <NoticeIconButton
            icon={ArrowRight02Icon}
            label={t("selfHeal.open")}
            onClick={() => void navigate({ to: SELF_HEAL_PATH, hash: SECTION_ID.selfHeal })}
          />
          <NoticeIconButton
            icon={XIcon}
            label={tc("actions.close")}
            onClick={() => {
              setHalted(false);
              document.getElementById("main")?.focus();
            }}
          />
        </>
      }
      data-slot="self-heal-halted"
      icon={Alert02Icon}
      variant="warning"
    >
      {t("selfHeal.haltedNotice")}
    </NoticeLine>
  );
}
