import {
  ArchiveIcon,
  CircleCheckIcon,
  FileUpIcon,
  PlusIcon,
  XIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type ChangeEvent,
  type JSX,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ActionError } from "@/components/shared/action-error";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { DataTablePagination } from "@/components/shared/data-table-pagination";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorState } from "@/components/shared/error-state";
import { NoticeIconButton, NoticeLine } from "@/components/shared/notice-line";
import { PageHeader, RefreshButton } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { Button } from "@/components/ui/button";
import { CardPanel } from "@/components/ui/card";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { markSignInReason } from "@/features/auth/sign-in-reason";
import { announce } from "@/lib/announce";
import {
  backupsQuery,
  createBackup,
  deleteBackup,
  downloadBackup,
  restoreBackup,
  restoreBackupUpload,
} from "@/lib/api/backups";
import { isApiError } from "@/lib/api/errors";
import { queryKeys } from "@/lib/api/query-keys";
import { settingsQuery } from "@/lib/api/settings";
import { tunnelQuery } from "@/lib/api/tunnel";
import type { BackupEntry } from "@/lib/api/types";
import { clearSession } from "@/lib/auth/session";
import { saveBlob } from "@/lib/download";
import { formatBytes, formatDateTime } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { isNotABackupError, listMeta, MAX_UPLOAD_BYTES, manualNote } from "./backup-model";
import {
  type BackupAction,
  type BackupRowActions,
  BackupsTable,
  ROW_FOCUS_ATTR,
} from "./backups-table";
import { ScheduleCard } from "./schedule-card";

const PAGE_SIZE = 10;

function useBusyRows(): {
  busy: ReadonlyMap<string, BackupAction>;
  isBusy: (id: string) => boolean;
  run: (id: string, action: BackupAction, task: () => Promise<void>) => Promise<void>;
} {
  const [busy, setBusy] = useState<ReadonlyMap<string, BackupAction>>(() => new Map());
  const busyRef = useRef(new Set<string>());
  const isBusy = useCallback((id: string) => busyRef.current.has(id), []);
  const run = useCallback(async (id: string, action: BackupAction, task: () => Promise<void>) => {
    if (busyRef.current.has(id)) return;
    busyRef.current.add(id);
    setBusy((current) => new Map(current).set(id, action));
    try {
      await task();
    } finally {
      busyRef.current.delete(id);
      setBusy((current) => {
        const next = new Map(current);
        next.delete(id);
        return next;
      });
    }
  }, []);
  return { busy, isBusy, run };
}

// Table and cards are both rendered; the CSS-hidden copy refuses focus.
function focusFirstShown(elements: readonly HTMLElement[]): void {
  for (const element of elements) {
    element.focus();
    if (document.activeElement === element) return;
  }
}

function rowFocusTargets(container: HTMLElement | null, id: string): HTMLElement[] {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(`[${ROW_FOCUS_ATTR}]`)).filter(
    (element) => element.getAttribute(ROW_FOCUS_ATTR) === id,
  );
}

interface Refocus {
  id: string;
  index: number;
}

type Failure =
  | { action: "create"; error: unknown }
  | { action: BackupAction; entry: BackupEntry; error: unknown }
  | { action: "upload"; file?: File; error: unknown };

function DownloadedNotice({ onDismiss }: { onDismiss: () => void }): JSX.Element {
  const { t } = useT("backups");
  return (
    <NoticeLine
      actions={
        <NoticeIconButton icon={XIcon} label={t("common:actions.close")} onClick={onDismiss} />
      }
      data-testid="backup-downloaded"
      icon={CircleCheckIcon}
      variant="success"
    >
      {t("common:text.joinSentences", { first: t("downloaded"), second: t("downloadHint") })}
    </NoticeLine>
  );
}

export function BackupsPage(): JSX.Element {
  const { t, lang } = useT("backups");
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const list = useQuery(backupsQuery());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadRef = useRef<HTMLButtonElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const { busy, isBusy, run } = useBusyRows();
  const listRef = useRef<HTMLDivElement | null>(null);
  const createRef = useRef<HTMLButtonElement | null>(null);
  const [refocus, setRefocus] = useState<Refocus | null>(null);
  const [page, setPage] = useState(1);
  const [failure, setFailure] = useState<Failure | null>(null);
  const failureRef = useRef<HTMLDivElement | null>(null);
  const [downloaded, setDownloaded] = useState<string | null>(null);
  const clearNotices = useCallback(() => {
    setFailure(null);
    setDownloaded(null);
  }, []);

  const invalidate = useCallback(
    () => queryClient.invalidateQueries({ queryKey: queryKeys.backups.all }),
    [queryClient],
  );

  const createPendingRef = useRef(false);
  const createPageRef = useRef(1);
  const create = useMutation({
    mutationFn: () => createBackup({ kind: "manual", note: manualNote(new Date()) }),
    onMutate: clearNotices,
    onSuccess: () => {
      if (!listRef.current?.contains(document.activeElement)) {
        setPage((current) => (current === createPageRef.current ? 1 : current));
      }
      announce(t("created"));
      void invalidate();
    },
    onError: (error) => setFailure({ action: "create", error }),
    onSettled: () => {
      createPendingRef.current = false;
    },
  });
  const startCreate = () => {
    if (createPendingRef.current) return;
    createPendingRef.current = true;
    createPageRef.current = page;
    create.mutate();
  };

  const envPassword = useQuery(settingsQuery()).data?.adminPasswordFromEnv === true;
  // proxy/backups_api.go applies the backup's link settings after replying; the link may drop.
  const viaLink = useQuery(tunnelQuery()).data?.viaLink === true;

  const finishRestore = useCallback(() => {
    markSignInReason("admin", envPassword ? "restoredEnvPassword" : "restored");
    clearSession("restored");
  }, [envPassword]);

  const restoreConfirm = useCallback(
    (title: string, target?: string) =>
      confirm({
        title,
        target,
        description: viaLink
          ? t("common:text.joinSentences", {
              first: t("restoreBody"),
              second: t("restoreViaLink"),
            })
          : t("restoreBody"),
        confirmLabel: t("restore"),
        variant: "danger",
      }),
    [confirm, t, viaLink],
  );

  const download = useCallback(
    (entry: BackupEntry) =>
      run(entry.id, "download", async () => {
        clearNotices();
        try {
          const { blob, filename } = await downloadBackup(entry.id);
          saveBlob(blob, filename || `kiro-backup-${entry.id}.json`);
          setDownloaded(entry.id);
        } catch (error) {
          setFailure({ action: "download", entry, error });
        }
      }),
    [run, clearNotices],
  );

  const restoreEntry = useCallback(
    (entry: BackupEntry) =>
      run(entry.id, "restore", async () => {
        clearNotices();
        try {
          await restoreBackup(entry.id);
        } catch (error) {
          setFailure({ action: "restore", entry, error });
          return;
        }
        finishRestore();
      }),
    [run, clearNotices, finishRestore],
  );

  const deleteEntry = useCallback(
    (entry: BackupEntry) =>
      run(entry.id, "delete", async () => {
        clearNotices();
        try {
          await deleteBackup(entry.id);
        } catch (error) {
          setFailure({ action: "delete", entry, error });
          return;
        }
        announce(t("deleted"));
        const now = queryClient.getQueryData(backupsQuery().queryKey) ?? [];
        const index = now.findIndex((row) => row.id === entry.id);
        setRefocus({ id: entry.id, index: Math.max(0, index) });
        await invalidate();
      }),
    [run, clearNotices, t, invalidate, queryClient],
  );

  const actions = useMemo<BackupRowActions>(
    () => ({
      busy,
      onDownload: (entry: BackupEntry) => void download(entry),
      onRestore: (entry: BackupEntry) =>
        void (async () => {
          if (isBusy(entry.id)) return;
          const time = formatDateTime(entry.createdAt, lang);
          if (!(await restoreConfirm(t("confirmRestore", { time }), time))) return;
          await restoreEntry(entry);
        })(),
      onDelete: (entry: BackupEntry) =>
        void (async () => {
          if (isBusy(entry.id)) return;
          const time = formatDateTime(entry.createdAt, lang);
          const ok = await confirm({
            title: t("confirmDelete", { time }),
            target: time,
            description: t("deleteBody"),
            confirmLabel: t("delete"),
            variant: "danger",
          });
          if (!ok) return;
          await deleteEntry(entry);
        })(),
    }),
    [busy, isBusy, t, lang, confirm, restoreConfirm, download, restoreEntry, deleteEntry],
  );

  const rows = list.data ?? [];
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageRows = useMemo(
    () => rows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    [rows, currentPage],
  );

  useLayoutEffect(() => {
    if (!refocus) return;
    if (rows.some((row) => row.id === refocus.id)) return;
    const container = listRef.current;
    if (!container) return;
    const next = rows[Math.min(refocus.index, rows.length - 1)];
    const targets = next
      ? rowFocusTargets(container, next.id)
      : createRef.current
        ? [createRef.current]
        : [];
    focusFirstShown(targets);
    setRefocus(null);
  }, [refocus, rows]);

  useLayoutEffect(() => {
    if (!failure || !("entry" in failure) || !list.data) return;
    if (list.data.some((row) => row.id === failure.entry.id)) return;
    if (failureRef.current?.contains(document.activeElement)) createRef.current?.focus();
    setFailure(null);
  }, [failure, list.data]);

  const focusRow = (id: string) =>
    focusFirstShown([
      ...rowFocusTargets(listRef.current, id),
      ...(createRef.current ? [createRef.current] : []),
    ]);

  const focusFailure = (current: Failure) => {
    if (current.action === "create") createRef.current?.focus();
    else if (current.action === "upload") uploadRef.current?.focus();
    else focusRow(current.entry.id);
  };

  const emptyState = useMemo(
    () => <EmptyState description={t("emptyBody")} icon={ArchiveIcon} inCard title={t("empty")} />,
    [t],
  );

  const upload = async (file: File) => {
    clearNotices();
    setUploading(true);
    try {
      await restoreBackupUpload(file);
    } catch (error) {
      setFailure(
        isApiError(error) && isNotABackupError(error)
          ? {
              action: "upload",
              error: t("notABackupBody", { detail: error.serverMessage.trim() }),
            }
          : { action: "upload", file, error },
      );
      return;
    } finally {
      setUploading(false);
    }
    finishRestore();
  };

  const onFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Reset so picking the same file again fires another change.
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      clearNotices();
      setFailure({
        action: "upload",
        error: t("fileTooLarge", { size: formatBytes(file.size, lang) }),
      });
      return;
    }
    if (!(await restoreConfirm(t("confirmUpload", { name: file.name }), file.name))) return;
    await upload(file);
  };

  const retry = (current: Failure) => {
    focusFailure(current);
    switch (current.action) {
      case "create":
        startCreate();
        break;
      case "upload":
        if (current.file) void upload(current.file);
        break;
      case "download":
        void download(current.entry);
        break;
      case "restore":
        void restoreEntry(current.entry);
        break;
      case "delete":
        void deleteEntry(current.entry);
        break;
    }
  };

  return (
    <div className="flex flex-col gap-4 md:gap-6">
      <PageHeader
        actions={
          <>
            <input
              accept="application/json,.json"
              className="hidden"
              data-testid="backup-upload-input"
              onChange={(event) => void onFileChange(event)}
              ref={fileInputRef}
              type="file"
            />
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    loading={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    ref={uploadRef}
                    variant="secondary"
                  />
                }
              >
                <HugeiconsIcon icon={FileUpIcon} aria-hidden="true" />
                {t("upload")}
              </TooltipTrigger>
              <TooltipPopup>{t("uploadHint")}</TooltipPopup>
            </Tooltip>
          </>
        }
        description={t("description")}
        title={t("title")}
      />

      <ScheduleCard />

      <SectionCard
        className="overflow-hidden"
        actions={
          <>
            <RefreshButton
              fetching={list.isFetching && !list.isPending}
              onRefresh={() => void invalidate()}
              variant="icon"
            />
            <Button loading={create.isPending} onClick={startCreate} ref={createRef}>
              <HugeiconsIcon icon={PlusIcon} aria-hidden="true" />
              {t("create")}
            </Button>
          </>
        }
        description={t("list.description")}
        icon={ArchiveIcon}
        id="backup-list"
        meta={list.data && rows.length > 0 ? listMeta(rows, t, lang) : undefined}
        slim
        title={t("list.title")}
      >
        {failure ? (
          <CardPanel ref={failureRef}>
            <ActionError
              error={failure.error}
              onDismiss={() => {
                setFailure(null);
                focusFailure(failure);
              }}
              onRetry={
                failure.action === "upload" && !failure.file ? undefined : () => retry(failure)
              }
            />
          </CardPanel>
        ) : null}
        {downloaded ? (
          <CardPanel>
            <DownloadedNotice
              onDismiss={() => {
                setDownloaded(null);
                focusRow(downloaded);
              }}
            />
          </CardPanel>
        ) : null}
        {list.isError && !list.data ? (
          <ErrorState
            compact
            error={list.error}
            onRetry={() => void list.refetch()}
            title={t("loadError")}
          />
        ) : (
          <div className="min-w-0" ref={listRef}>
            <BackupsTable
              actions={actions}
              emptyState={emptyState}
              loading={list.isPending}
              pageSize={PAGE_SIZE}
              rows={pageRows}
            />
          </div>
        )}
      </SectionCard>
      {rows.length > PAGE_SIZE ? (
        <DataTablePagination
          onPageChange={(next) => {
            setPage(next);
            document.getElementById("backup-list")?.scrollIntoView({ block: "start" });
          }}
          page={currentPage}
          pageSize={PAGE_SIZE}
          total={rows.length}
        />
      ) : null}
    </div>
  );
}
