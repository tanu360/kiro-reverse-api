import {
  CheckIcon,
  Copy01Icon,
  Download01Icon,
  Search01Icon,
  SquareLock02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import { type JSX, memo, useCallback, useId, useMemo, useRef, useState } from "react";
import { ActionError } from "@/components/shared/action-error";
import { ChoiceListSkeleton } from "@/components/shared/choice-card";
import { ErrorState } from "@/components/shared/error-state";
import { ResponsiveDialog } from "@/components/shared/responsive-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useSavedFlash } from "@/hooks/use-saved-flash";
import { announce } from "@/lib/announce";
import { accountsQuery, exportAccounts } from "@/lib/api/accounts";
import type { Account, ExportData } from "@/lib/api/types";
import { copyText } from "@/lib/clipboard";
import { saveJson } from "@/lib/download";
import { formatNumber } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { AuthIcon, accountMeta, StatusPill, useAccountName } from "./account-cells";
import {
  accountStatus,
  buildExportCopy,
  exportFilename,
  matchesQuery,
  STATUS_GROUPS,
  type StatusGroup,
  statusGroup,
} from "./account-model";
import { useAllowOverUsage } from "./use-allow-over-usage";

const NO_ACCOUNTS: Account[] = [];
const NOTHING: ReadonlySet<string> = new Set();

type ExportTask = "copy" | "download";
type QuickGroup = "all" | StatusGroup;
const QUICK_GROUPS: readonly QuickGroup[] = ["all", ...STATUS_GROUPS];

const ExportRow = memo(function ExportRow({
  account,
  checked,
  onToggle,
}: {
  account: Account;
  checked: boolean;
  onToggle: (id: string) => void;
}): JSX.Element {
  const { t } = useT("accounts");
  const name = useAccountName()(account);
  const id = `export-${account.id}`;
  return (
    <li>
      <label
        className="flex cursor-pointer items-center gap-3 px-4 py-2 hover:bg-(--row-hover)"
        htmlFor={id}
      >
        <Checkbox
          aria-labelledby={`${id}-name`}
          checked={checked}
          id={id}
          onCheckedChange={() => {
            onToggle(account.id);
          }}
        />
        <AuthIcon account={account} />
        <span className="min-w-0 flex-1">
          <span
            id={`${id}-name`}
            className={
              name.mono
                ? "block truncate font-mono text-meta"
                : "block truncate font-medium text-sm/5"
            }
          >
            {name.text}
          </span>
          <span className="block truncate text-meta text-muted-foreground">
            {accountMeta(account, t)}
          </span>
        </span>
        <StatusPill account={account} plain size="sm" />
      </label>
    </li>
  );
});

// The export holds live secrets: never log or cache it.
export const ExportDialog = memo(function ExportDialog({
  open,
  onOpenChange,
  initialSelection,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialSelection?: readonly string[];
}): JSX.Element {
  const { t, lang } = useT("accounts");
  const { t: tc } = useT();
  const selectAllId = useId();
  const list = useQuery({ ...accountsQuery(), enabled: open });
  const accounts = list.data ?? NO_ACCOUNTS;
  const [chosen, setChosen] = useState<Set<string> | null>(null);
  const selected = chosen ?? NOTHING;
  const [query, setQuery] = useState("");
  const [pick, setPick] = useState<QuickGroup | null>(null);
  const [busy, setBusy] = useState<ExportTask | null>(null);
  const [failure, setFailure] = useState<{
    task: ExportTask;
    error: unknown;
    message?: string;
  } | null>(null);
  const copied = useSavedFlash();
  const copyRef = useRef<HTMLButtonElement | null>(null);
  const downloadRef = useRef<HTMLButtonElement | null>(null);

  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setChosen(initialSelection ? new Set(initialSelection) : null);
      setQuery("");
      setPick(null);
      setFailure(null);
      copied.clear();
    }
  }

  if (open && chosen === null && list.data && !list.isFetching) {
    setChosen(new Set(list.data.map((account) => account.id)));
  }
  const loading = list.data === undefined || chosen === null;

  const allowOverUsage = useAllowOverUsage();
  const groups = useMemo(() => {
    const now = Math.floor(Date.now() / 1000);
    return new Map(
      accounts.map((account) => [
        account.id,
        statusGroup(accountStatus(account, now, allowOverUsage)),
      ]),
    );
  }, [accounts, allowOverUsage]);
  const groupIdLists = useMemo(
    () =>
      Object.fromEntries(
        QUICK_GROUPS.map((group) => [
          group,
          accounts
            .filter((account) => group === "all" || groups.get(account.id) === group)
            .map((account) => account.id),
        ]),
      ) as Record<QuickGroup, string[]>,
    [accounts, groups],
  );
  const groupIds = (group: QuickGroup) => groupIdLists[group];
  const pickedGroup = useMemo(() => {
    const matches = (group: QuickGroup) => {
      const ids = groupIdLists[group];
      return ids.length > 0 && ids.length === selected.size && ids.every((id) => selected.has(id));
    };
    return pick && matches(pick) ? pick : QUICK_GROUPS.find(matches);
  }, [groupIdLists, selected, pick]);

  const visible = useMemo(
    () => accounts.filter((account) => matchesQuery(account, query)),
    [accounts, query],
  );
  const visibleSelected = useMemo(
    () => visible.filter((account) => selected.has(account.id)).length,
    [visible, selected],
  );
  const allVisible = visible.length > 0 && visibleSelected === visible.length;
  const someVisible = visibleSelected > 0 && !allVisible;

  const toggle = useCallback((id: string) => {
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleVisible = () => {
    setChosen((current) => {
      const next = new Set(current);
      for (const account of visible) {
        if (allVisible) next.delete(account.id);
        else next.add(account.id);
      }
      return next;
    });
  };

  const selectedIds = () => accounts.filter((a) => selected.has(a.id)).map((a) => a.id);
  const selectedCount = useMemo(
    () => accounts.reduce((count, account) => count + (selected.has(account.id) ? 1 : 0), 0),
    [accounts, selected],
  );

  const fetchExport = async (task: ExportTask): Promise<ExportData | null> => {
    const ids = selectedIds();
    if (ids.length === 0) return null;
    try {
      return await exportAccounts(ids);
    } catch (error) {
      setFailure({ task, error });
      return null;
    }
  };

  const withBusy = async (kind: ExportTask, task: () => Promise<void>) => {
    if (busy) return;
    setBusy(kind);
    setFailure(null);
    try {
      await task();
    } finally {
      setBusy(null);
    }
  };

  const onCopy = () => {
    const ids = selectedIds();
    if (ids.length === 0) return;
    copied.clear();
    let fetchError: unknown = null;
    // Pass the promise to copyText at once so Safari keeps the user activation.
    const text = exportAccounts(ids).then(
      (data) => JSON.stringify(buildExportCopy(data), null, 2),
      (error: unknown) => {
        fetchError = error;
        throw error;
      },
    );
    void withBusy("copy", async () => {
      const ok = await copyText(text);
      if (ok) {
        copied.flash();
        announce(t("export.copied"));
      } else if (fetchError) setFailure({ task: "copy", error: fetchError });
      else setFailure({ task: "copy", error: null, message: tc("copy.failed") });
    });
  };

  const onDownload = () =>
    withBusy("download", async () => {
      const data = await fetchExport("download");
      if (data) saveJson(data, exportFilename());
    });

  const taskControl = (task: ExportTask) =>
    task === "copy" ? copyRef.current : downloadRef.current;
  const retry = (task: ExportTask) => {
    taskControl(task)?.focus();
    if (task === "copy") onCopy();
    else void onDownload();
  };

  const nothingSelected = selectedCount === 0;

  const iconOnly = useMediaQuery("max-sm");
  const footerAction = (name: string, button: JSX.Element) =>
    iconOnly ? (
      <Tooltip>
        <TooltipTrigger aria-label={name} render={button} />
        <TooltipPopup>{name}</TooltipPopup>
      </Tooltip>
    ) : (
      button
    );

  return (
    <ResponsiveDialog
      description={t("export.pickDescription")}
      footer={
        <div className="flex gap-2 sm:contents">
          <Button
            className="max-sm:flex-1"
            onClick={() => {
              onOpenChange(false);
            }}
            variant="ghost"
          >
            {tc("actions.cancel")}
          </Button>
          {footerAction(
            t("export.copyJson"),
            <Button
              disabled={nothingSelected || (busy !== null && busy !== "copy")}
              loading={busy === "copy"}
              onClick={onCopy}
              ref={copyRef}
              size={iconOnly ? "icon" : "default"}
              variant="secondary"
            >
              {copied.saved ? (
                <HugeiconsIcon
                  icon={CheckIcon}
                  aria-hidden="true"
                  className="text-success-foreground"
                />
              ) : (
                <HugeiconsIcon icon={Copy01Icon} aria-hidden="true" />
              )}
              {iconOnly ? null : copied.saved ? tc("copy.copied") : t("export.copyJson")}
            </Button>,
          )}
          {footerAction(
            t("export.downloadJson"),
            <Button
              disabled={nothingSelected || (busy !== null && busy !== "download")}
              loading={busy === "download"}
              onClick={() => void onDownload()}
              ref={downloadRef}
              size={iconOnly ? "icon" : "default"}
            >
              <HugeiconsIcon icon={Download01Icon} aria-hidden="true" />
              {iconOnly ? null : t("export.downloadJson")}
            </Button>,
          )}
        </div>
      }
      onOpenChange={onOpenChange}
      open={open}
      panel={false}
      size="xl"
      title={t("export.title")}
    >
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-4 pt-1 pb-4 max-sm:h-dvh">
        <Alert role="note" variant="warning">
          <HugeiconsIcon icon={SquareLock02Icon} aria-hidden="true" />
          <AlertDescription>{t("export.description")}</AlertDescription>
        </Alert>
        {failure ? (
          <ActionError
            error={failure.error}
            message={failure.message}
            onDismiss={() => {
              taskControl(failure.task)?.focus();
              setFailure(null);
            }}
            onRetry={() => {
              retry(failure.task);
            }}
          />
        ) : null}
        <div className="flex min-h-0 flex-1 flex-col gap-3 sm:h-104 sm:flex-initial">
          <InputGroup>
            <InputGroupAddon>
              <HugeiconsIcon icon={Search01Icon} aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              aria-label={t("export.search")}
              autoComplete="off"
              onChange={(event) => {
                setQuery(event.target.value);
              }}
              placeholder={t("export.search")}
              type="search"
              value={query}
            />
          </InputGroup>
          <fieldset
            aria-label={t("export.quickSelect")}
            className="m-0 flex min-w-0 flex-wrap items-center gap-1.5 border-0 p-0"
          >
            {QUICK_GROUPS.map((group) => {
              const count = groupIds(group).length;
              return (
                <button
                  aria-pressed={pickedGroup === group}
                  className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-2.5 font-medium text-xs transition-colors focus-visible:focus-outline disabled:cursor-default disabled:opacity-50 aria-pressed:bg-foreground aria-pressed:text-background not-aria-pressed:text-muted-foreground not-aria-pressed:shadow-[inset_0_0_0_1px_var(--border)] not-aria-pressed:hover:bg-accent not-aria-pressed:hover:text-foreground pointer-coarse:h-8"
                  disabled={count === 0}
                  key={group}
                  onClick={() => {
                    setPick(group);
                    setChosen(new Set(groupIds(group)));
                  }}
                  type="button"
                >
                  {t(
                    group === "all"
                      ? "filter.all"
                      : group === "attention"
                        ? "filter.attention"
                        : `health.${group}`,
                  )}
                  <span className="tabular-nums opacity-70">{formatNumber(count, lang)}</span>
                </button>
              );
            })}
            <p
              aria-live="polite"
              className="ms-auto ps-1.5 text-meta text-muted-foreground tabular-nums"
            >
              {loading
                ? null
                : nothingSelected
                  ? t("export.noSelection")
                  : t("export.selected", { count: selectedCount })}
            </p>
          </fieldset>
          <label
            className="flex cursor-pointer items-center gap-3 self-start ps-4.25 font-medium text-sm/5"
            htmlFor={selectAllId}
          >
            <Checkbox
              checked={allVisible}
              disabled={visible.length === 0}
              id={selectAllId}
              indeterminate={someVisible}
              onCheckedChange={toggleVisible}
            />
            {t("export.selectAll")}
          </label>
          {list.isError && !list.data ? (
            <ErrorState
              compact
              error={list.error}
              onRetry={() => void list.refetch()}
              retrying={list.isFetching}
              title={t("loadError")}
            />
          ) : loading ? (
            <ChoiceListSkeleton description label={tc("state.loading")} />
          ) : visible.length > 0 ? (
            <ScrollArea
              className="min-h-0 flex-1 rounded-xl border border-border-subtle"
              overscrollContain
              scrollFade
            >
              {/* relative keeps the absolute sr-only text inside the scroll box, else the dialog stretches. */}
              <ul aria-label={t("export.list")} className="relative divide-y divide-border-subtle">
                {visible.map((account) => (
                  <ExportRow
                    account={account}
                    checked={selected.has(account.id)}
                    key={account.id}
                    onToggle={toggle}
                  />
                ))}
              </ul>
            </ScrollArea>
          ) : (
            <p className="m-auto text-muted-foreground text-sm">{tc("state.noMatches")}</p>
          )}
        </div>
      </div>
    </ResponsiveDialog>
  );
});
