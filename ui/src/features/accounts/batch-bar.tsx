import {
  CircleCheckIcon,
  CircleOffIcon,
  Delete02Icon,
  Download01Icon,
  Layers01Icon,
  Refresh01Icon,
  Tag01Icon,
  XIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { useQueryClient } from "@tanstack/react-query";
import { type JSX, useState } from "react";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Toolbar, ToolbarButton, ToolbarGroup, ToolbarSeparator } from "@/components/ui/toolbar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsMobile } from "@/hooks/use-media-query";
import { announce } from "@/lib/announce";
import { accountRefsQuery, batchAccounts } from "@/lib/api/accounts";
import type {
  AccountActionResult,
  AccountRef,
  BatchAccountsResponse,
  BatchAction,
  BatchDeleteResponse,
  BatchEnableDisableResponse,
  BatchRefreshModelsResponse,
  BatchRefreshResponse,
} from "@/lib/api/types";
import { formatNumber } from "@/lib/format";
import { type TFunction, useT } from "@/lib/i18n";
import { useDisplayEmail } from "@/lib/privacy";
import { cn } from "@/lib/utils";
import type { ReportAccountFailure } from "./account-failure";
import { describeFailures, isBanned } from "./account-model";
import { useInvalidateAccounts } from "./use-account-actions";

const BAR_POSITION =
  "sticky bottom-[calc(env(safe-area-inset-bottom,0px)+(--spacing(3)))] z-20 floating-shadow";

const CONFIRM_KEYS: Record<BatchAction, string> = {
  enable: "batch.confirmEnable",
  disable: "batch.confirmDisable",
  refresh: "batch.confirmRefresh",
  refreshModels: "batch.confirmRefreshModels",
  delete: "batch.confirmDelete",
};

const WAITING = "aria-disabled:not-aria-busy:opacity-40";

const ACTION_ICONS: Record<BatchAction, IconSvgElement> = {
  enable: CircleCheckIcon,
  disable: CircleOffIcon,
  refresh: Refresh01Icon,
  refreshModels: Layers01Icon,
  delete: Delete02Icon,
};

export function useAccountRefs(): () => Promise<AccountRef[]> {
  const queryClient = useQueryClient();
  return () => queryClient.query(accountRefsQuery());
}

export function useAccountNames(): (accounts: readonly AccountRef[]) => (id: string) => string {
  const displayEmail = useDisplayEmail();
  return (accounts) => (id) => {
    const account = accounts.find((item) => item.id === id);
    return account ? displayEmail(account.email, account.id) : id;
  };
}

export function failedIdsIn(
  results: readonly AccountActionResult[] | undefined,
  accounts: readonly AccountRef[],
): string[] {
  const failed = new Set((results ?? []).filter((row) => !row.ok).map((row) => row.id));
  return accounts.filter((account) => failed.has(account.id)).map((account) => account.id);
}

export function useBatchActions({
  selectedIds,
  select,
  report,
  target,
}: {
  selectedIds: string[];
  select: (ids: string[]) => void;
  report: ReportAccountFailure;
  target: (action: BatchAction) => HTMLElement | null | undefined;
}): { running: BatchAction | null; run: (action: BatchAction) => Promise<void> } {
  const { t } = useT("accounts");
  const { t: tc } = useT();
  const confirm = useConfirm();
  const invalidate = useInvalidateAccounts();
  const readRefs = useAccountRefs();
  const namesIn = useAccountNames();
  const [running, setRunning] = useState<BatchAction | null>(null);

  const execute = async (action: BatchAction, ids: string[]) => {
    report(null);
    setRunning(action);
    try {
      const accounts = await readRefs();
      const result = await batchAccounts({ ids, action });
      const outcome = batchOutcome(action, result, namesIn(accounts), t);
      if (outcome.failed) {
        const again = failedIdsIn(result.results, accounts);
        select(again);
        report({
          error: null,
          message: outcome.details
            ? tc("text.joinSentences", { first: outcome.title, second: outcome.details })
            : outcome.title,
          retry: again.length > 0 ? () => void execute(action, again) : undefined,
          target: () => target(action),
          accountIds: again,
        });
      } else {
        announce(outcome.title);
        select([]);
      }
    } catch (error) {
      report({
        error,
        retry: () => {
          select(ids);
          void execute(action, ids);
        },
        target: () => target(action),
        accountIds: ids,
      });
    } finally {
      setRunning(null);
      await invalidate({ withStatus: true });
    }
  };

  const run = async (action: BatchAction) => {
    if (running || selectedIds.length === 0) return;
    // The server would clear a ban on enable, so banned accounts are left out.
    const banned = new Set<string>();
    if (action === "enable") {
      try {
        for (const account of await readRefs()) if (isBanned(account)) banned.add(account.id);
      } catch (error) {
        report({ error, retry: () => void run(action), target: () => target(action) });
        return;
      }
    }
    const ids = selectedIds.filter((id) => !banned.has(id));
    const skipped = selectedIds.length - ids.length;
    if (ids.length === 0) {
      report({
        error: null,
        message: t("batch.enableAllBanned", { count: skipped }),
        target: () => target(action),
        accountIds: selectedIds,
      });
      return;
    }
    const ok = await confirm({
      title: t(CONFIRM_KEYS[action], { count: ids.length }),
      description:
        action === "delete"
          ? t("confirmDelete.body")
          : skipped > 0
            ? t("batch.enableSkipsBanned", { count: skipped })
            : undefined,
      confirmLabel: t(`batch.verb.${action}`),
      variant: action === "disable" || action === "delete" ? "danger" : "default",
    });
    if (!ok) return;
    await execute(action, ids);
  };

  return { running, run };
}

export function BatchBar({
  selectedIds,
  running,
  onRun,
  onClear,
  onExport,
  onTags,
}: {
  selectedIds: string[];
  running: BatchAction | null;
  onRun: (action: BatchAction) => void;
  onClear: () => void;
  onExport: () => void;
  onTags: () => void;
}): JSX.Element {
  const { t, lang } = useT("accounts");
  const isMobile = useIsMobile();
  const count = selectedIds.length;
  const run = (action: BatchAction) => {
    if (!running && count > 0) onRun(action);
  };

  const busy = running !== null;
  const runningLabel =
    running === "delete"
      ? t("batch.deleting")
      : running === "refreshModels"
        ? t("detail.refreshingModels")
        : running
          ? t("batch.processing")
          : null;
  const countLabel = (
    <p
      aria-live="polite"
      className={cn(
        "whitespace-nowrap text-sm tabular-nums",
        isMobile ? "min-w-0 flex-1 px-1 font-semibold" : "ps-2.5 pe-1.5 font-medium",
      )}
    >
      {isMobile ? (
        <>
          <span aria-hidden="true">{formatNumber(count, lang)}</span>
          <span className="sr-only">{t("batch.selected", { count })}</span>
        </>
      ) : (
        t("batch.selected", { count })
      )}
      {runningLabel ? <span className="sr-only">{runningLabel}</span> : null}
    </p>
  );

  const actionButton = (action: BatchAction, label: string, name?: string) => (
    <ToolbarButton
      aria-label={name}
      className={WAITING}
      data-batch-action={action}
      disabled={busy && running !== action}
      key={action}
      onClick={() => {
        run(action);
      }}
      render={
        <Button
          loading={running === action}
          size="sm"
          variant={action === "delete" ? "on-primary-danger" : "on-primary"}
        />
      }
    >
      <HugeiconsIcon icon={ACTION_ICONS[action]} aria-hidden="true" />
      {label}
    </ToolbarButton>
  );

  const iconButton = (
    name: string,
    icon: IconSvgElement,
    onClick: () => void,
    action?: BatchAction,
  ) => (
    <Tooltip key={name}>
      <TooltipTrigger
        render={
          <ToolbarButton
            aria-label={name}
            className={WAITING}
            data-batch-action={action}
            disabled={busy && (action === undefined || running !== action)}
            onClick={onClick}
            render={
              <Button
                loading={action !== undefined && running === action}
                size="icon-sm"
                variant={action === "delete" ? "on-primary-danger" : "on-primary"}
              />
            }
          />
        }
      >
        <HugeiconsIcon icon={icon} aria-hidden="true" />
      </TooltipTrigger>
      <TooltipPopup>{name}</TooltipPopup>
    </Tooltip>
  );
  const iconAction = (action: BatchAction, name: string) =>
    iconButton(
      name,
      ACTION_ICONS[action],
      () => {
        run(action);
      },
      action,
    );

  const clearButton = (
    <Tooltip>
      <TooltipTrigger
        render={
          <ToolbarButton
            aria-label={t("batch.clear")}
            className={cn(busy && "invisible")}
            disabled={busy}
            focusableWhenDisabled={false}
            onClick={onClear}
            render={<Button size="icon-sm" variant="on-primary" />}
          />
        }
      >
        <HugeiconsIcon icon={XIcon} aria-hidden="true" />
      </TooltipTrigger>
      <TooltipPopup>{t("batch.clear")}</TooltipPopup>
    </Tooltip>
  );

  return (
    <Toolbar
      aria-label={t("batch.label")}
      className={cn(
        BAR_POSITION,
        "flex-wrap",
        !isMobile && "max-w-full justify-center self-center",
      )}
      data-slot="batch-bar"
      variant="inverted"
    >
      {isMobile ? (
        <>
          <ToolbarGroup className="min-w-0 flex-1">
            {clearButton}
            {countLabel}
          </ToolbarGroup>
          <ToolbarGroup className="min-[375px]:gap-2">
            {iconAction("enable", t("batch.enable"))}
            {iconAction("disable", t("batch.disable"))}
            {iconAction("refresh", t("batch.refresh"))}
            {iconAction("refreshModels", t("batch.refreshModels"))}
            {iconButton(t("metadata.batchTags"), Tag01Icon, onTags)}
            {iconButton(t("batch.export"), Download01Icon, onExport)}
            {iconAction("delete", t("batch.delete"))}
          </ToolbarGroup>
        </>
      ) : (
        <>
          <ToolbarGroup>
            {countLabel}
            {clearButton}
          </ToolbarGroup>
          <ToolbarSeparator orientation="vertical" />
          <ToolbarGroup>
            {actionButton("enable", t("batch.enableShort"), t("batch.enable"))}
            {actionButton("disable", t("batch.disableShort"), t("batch.disable"))}
            {actionButton("refresh", t("batch.refresh"))}
            {actionButton("refreshModels", t("batch.refreshModels"))}
            <ToolbarButton
              className={WAITING}
              disabled={busy}
              onClick={onTags}
              render={<Button size="sm" variant="on-primary" />}
            >
              <HugeiconsIcon icon={Tag01Icon} aria-hidden="true" />
              {t("metadata.batchTags")}
            </ToolbarButton>
            <ToolbarButton
              aria-label={t("batch.export")}
              className={WAITING}
              disabled={busy}
              onClick={onExport}
              render={<Button size="sm" variant="on-primary" />}
            >
              <HugeiconsIcon icon={Download01Icon} aria-hidden="true" />
              {t("actions.export")}
            </ToolbarButton>
          </ToolbarGroup>
          <ToolbarSeparator orientation="vertical" />
          {actionButton("delete", t("batch.verb.delete"), t("batch.delete"))}
        </>
      )}
    </Toolbar>
  );
}

interface BatchOutcome {
  failed: boolean;
  title: string;
  details: string;
}

function batchOutcome(
  action: BatchAction,
  result: BatchAccountsResponse,
  nameOf: (id: string) => string,
  t: TFunction,
): BatchOutcome {
  const results: AccountActionResult[] | undefined = result.results;
  const failedCount = (result as { failed?: number }).failed ?? 0;
  const details = describeFailures(results, nameOf, t);
  const failed = failedCount > 0;
  if (action === "refresh") {
    const { refreshed = 0, suspended = 0 } = result as Partial<BatchRefreshResponse>;
    return {
      failed,
      title:
        suspended > 0
          ? t("batch.refreshSuspendedResult", { count: refreshed, suspended, failed: failedCount })
          : t("batch.refreshResult", { count: refreshed, failed: failedCount }),
      details,
    };
  }
  if (action === "refreshModels") {
    const { refreshed = 0 } = result as Partial<BatchRefreshModelsResponse>;
    return {
      failed,
      title: t("batch.refreshModelsResult", { count: refreshed, failed: failedCount }),
      details,
    };
  }
  if (action === "delete") {
    const { deleted = 0 } = result as Partial<BatchDeleteResponse>;
    return {
      failed,
      title: t("batch.deleteResult", { count: deleted, failed: failedCount }),
      details,
    };
  }
  const { count = 0 } = result as Partial<BatchEnableDisableResponse>;
  return {
    failed,
    title: t(action === "enable" ? "batch.enableResult" : "batch.disableResult", { count }),
    details,
  };
}
