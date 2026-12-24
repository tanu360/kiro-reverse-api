import {
  CheckIcon,
  Copy01Icon,
  Delete02Icon,
  EllipsisVerticalIcon,
  FlaskConicalIcon,
  Login03Icon,
  PanelRightOpenIcon,
  Refresh01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type JSX, type ReactElement, type Ref, useRef } from "react";
import { Button, ICON_BUTTON_PULL } from "@/components/ui/button";
import { CompactOnPhone } from "@/components/ui/compact-actions";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { serverDataText } from "@/lib/api/server-errors";
import type { Account } from "@/lib/api/types";
import { useT } from "@/lib/i18n";
import { useDisplayEmail } from "@/lib/privacy";
import { cn } from "@/lib/utils";
import { useAccountName } from "./account-cells";
import { inRotation, isBanned, isSuspended } from "./account-model";
import { useOpenRelogin } from "./relogin-context";
import {
  useCopyAccountJson,
  useDeleteAccount,
  useRefreshAccount,
  useToggleEnabled,
} from "./use-account-actions";

export interface RowActionHandlers {
  onTest: (account: Account) => void;
  onDetails: (account: Account) => void;
}

export function EnabledSwitch({ account }: { account: Account }): JSX.Element {
  const { t } = useT("accounts");
  const displayEmail = useDisplayEmail();
  const switchRef = useRef<HTMLElement | null>(null);
  const toggle = useToggleEnabled(account, () => switchRef.current);
  const label = t("actions.enableAccount", { email: displayEmail(account.email, account.id) });
  if (isBanned(account)) {
    const reason =
      serverDataText(account.banReason, t) ||
      t(isSuspended(account) ? "lockedSwitch.suspended" : "lockedSwitch.banned");
    return (
      <Tooltip>
        {/* A disabled switch does not open a tooltip itself, so the wrapper takes the hover. */}
        <TooltipTrigger render={<span className="inline-flex" />}>
          <Switch aria-label={label} checked={account.enabled} disabled />
        </TooltipTrigger>
        <TooltipPopup>{reason}</TooltipPopup>
      </Tooltip>
    );
  }
  return (
    <Switch
      aria-label={label}
      checked={inRotation(account)}
      disabled={toggle.isPending}
      onCheckedChange={(checked) => {
        toggle.mutate(checked);
      }}
      ref={switchRef}
    />
  );
}

function useManageActions() {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const target = () => triggerRef.current;
  const copyJson = useCopyAccountJson(target);
  const remove = useDeleteAccount(target);
  return {
    triggerRef,
    copyJson,
    remove,
    busy: copyJson.copying || remove.deleting,
    copied: copyJson.copied,
  };
}

type ManageActions = Omit<ReturnType<typeof useManageActions>, "triggerRef">;

function MenuTriggerIcon({ busy, copied }: { busy: boolean; copied: boolean }): JSX.Element {
  if (busy) return <Spinner aria-hidden="true" />;
  if (copied) {
    return (
      <HugeiconsIcon icon={CheckIcon} aria-hidden="true" className="text-success-foreground" />
    );
  }
  return <HugeiconsIcon icon={EllipsisVerticalIcon} aria-hidden="true" />;
}

function ManageMenuItems({
  account,
  manage,
}: {
  account: Account;
  manage: ManageActions;
}): JSX.Element {
  const { t } = useT("accounts");
  const openRelogin = useOpenRelogin();
  return (
    <>
      {openRelogin ? (
        <MenuItem
          onClick={() => {
            openRelogin(account);
          }}
        >
          <HugeiconsIcon icon={Login03Icon} aria-hidden="true" />
          {t("actions.relogin")}
        </MenuItem>
      ) : null}
      <MenuItem
        disabled={manage.copyJson.copying}
        onClick={() => void manage.copyJson.copy(account.id)}
      >
        <HugeiconsIcon icon={Copy01Icon} aria-hidden="true" />
        {t("actions.copyJson")}
      </MenuItem>
      <MenuSeparator />
      <MenuItem
        disabled={manage.remove.deleting}
        onClick={() => void manage.remove.remove(account)}
        variant="destructive"
      >
        <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
        {t("actions.delete")}
      </MenuItem>
    </>
  );
}

function IconAction({
  label,
  description,
  onClick,
  children,
  busy = false,
  ref,
}: {
  ref?: Ref<HTMLButtonElement>;
  label: string;
  description: string;
  onClick: () => void;
  children: ReactElement;
  busy?: boolean;
}): JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            aria-description={description}
            aria-label={label}
            loading={busy}
            onClick={onClick}
            ref={ref}
            size="icon"
            variant="quiet"
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  );
}

export function AccountRowActions({
  account,
  onTest,
  onDetails,
  variant = "inline",
}: RowActionHandlers & { account: Account; variant?: "inline" | "menu" }): JSX.Element {
  const { t } = useT("accounts");
  const { t: tc } = useT();
  const name = useAccountName()(account).text;
  const refreshRef = useRef<HTMLButtonElement | null>(null);
  const { triggerRef, ...manage } = useManageActions();
  const refresh = useRefreshAccount(account.id, () =>
    variant === "menu" ? triggerRef.current : refreshRef.current,
  );
  const menuItems = <ManageMenuItems account={account} manage={manage} />;

  if (variant === "menu") {
    return (
      <Menu>
        {/* Not loading: a loading Button drops the click that would open the menu. */}
        <MenuTrigger
          render={
            <Button
              aria-busy={refresh.isPending || manage.busy || undefined}
              aria-description={name}
              aria-label={t("actions.more")}
              data-account-menu=""
              ref={triggerRef}
              size="icon"
              variant="quiet"
            />
          }
        >
          <MenuTriggerIcon busy={refresh.isPending || manage.busy} copied={manage.copied} />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem
            disabled={refresh.isPending}
            onClick={() => {
              refresh.mutate();
            }}
          >
            <HugeiconsIcon icon={Refresh01Icon} aria-hidden="true" />
            {t("actions.refreshUsage")}
          </MenuItem>
          <MenuItem
            onClick={() => {
              onTest(account);
            }}
          >
            <HugeiconsIcon icon={FlaskConicalIcon} aria-hidden="true" />
            {t("actions.test")}
          </MenuItem>
          <MenuItem
            onClick={() => {
              onDetails(account);
            }}
          >
            <HugeiconsIcon icon={PanelRightOpenIcon} aria-hidden="true" />
            {t("actions.details")}
          </MenuItem>
          {menuItems}
        </MenuPopup>
      </Menu>
    );
  }

  return (
    <div className="flex items-center justify-end gap-0.5">
      <IconAction
        busy={refresh.isPending}
        description={name}
        label={t("actions.refreshUsage")}
        onClick={() => {
          refresh.mutate();
        }}
        ref={refreshRef}
      >
        <HugeiconsIcon icon={Refresh01Icon} aria-hidden="true" />
      </IconAction>
      <IconAction
        description={name}
        label={t("actions.test")}
        onClick={() => {
          onTest(account);
        }}
      >
        <HugeiconsIcon icon={FlaskConicalIcon} aria-hidden="true" />
      </IconAction>
      <Menu>
        <Tooltip>
          <TooltipTrigger
            render={
              <MenuTrigger
                render={
                  <Button
                    aria-busy={manage.busy || undefined}
                    aria-description={name}
                    aria-label={t("actions.more")}
                    data-account-menu=""
                    ref={triggerRef}
                    size="icon"
                    variant="quiet"
                  />
                }
              />
            }
          >
            <MenuTriggerIcon busy={manage.busy} copied={manage.copied} />
          </TooltipTrigger>
          <TooltipPopup>{manage.copied ? tc("copy.copied") : t("actions.more")}</TooltipPopup>
        </Tooltip>
        <MenuPopup align="end">
          <MenuItem
            onClick={() => {
              onDetails(account);
            }}
          >
            <HugeiconsIcon icon={PanelRightOpenIcon} aria-hidden="true" />
            {t("actions.details")}
          </MenuItem>
          {menuItems}
        </MenuPopup>
      </Menu>
    </div>
  );
}

export function AccountSheetActions({
  account,
  onTest,
  className,
}: {
  account: Account;
  onTest: () => void;
  className?: string;
}): JSX.Element {
  const { t } = useT("accounts");
  const { t: tc } = useT();
  const refreshRef = useRef<HTMLButtonElement | null>(null);
  const refresh = useRefreshAccount(account.id, () => refreshRef.current);
  const { triggerRef, ...manage } = useManageActions();
  return (
    <CompactOnPhone>
      <div className={cn("flex flex-wrap items-center gap-2", className)}>
        <Button onClick={onTest} size="sm" variant="secondary">
          <HugeiconsIcon icon={FlaskConicalIcon} aria-hidden="true" />
          {t("actions.test")}
        </Button>
        <Button
          loading={refresh.isPending}
          onClick={() => {
            refresh.mutate();
          }}
          ref={refreshRef}
          size="sm"
          variant="secondary"
        >
          <HugeiconsIcon icon={Refresh01Icon} aria-hidden="true" />
          {t("actions.refreshUsage")}
        </Button>
        <div className="ms-auto flex items-center gap-2">
          <span aria-hidden="true" className="text-muted-foreground text-sm max-sm:hidden">
            {t("columns.enabled")}
          </span>
          <EnabledSwitch account={account} />
          <Menu>
            <Tooltip>
              <TooltipTrigger
                render={
                  <MenuTrigger
                    render={
                      <Button
                        aria-busy={manage.busy || undefined}
                        aria-label={t("actions.more")}
                        className={ICON_BUTTON_PULL["icon-sm"].end}
                        ref={triggerRef}
                        size="icon-sm"
                        variant="quiet"
                      />
                    }
                  />
                }
              >
                <MenuTriggerIcon busy={manage.busy} copied={manage.copied} />
              </TooltipTrigger>
              <TooltipPopup>{manage.copied ? tc("copy.copied") : t("actions.more")}</TooltipPopup>
            </Tooltip>
            <MenuPopup align="end">
              <ManageMenuItems account={account} manage={manage} />
            </MenuPopup>
          </Menu>
        </div>
      </div>
    </CompactOnPhone>
  );
}
