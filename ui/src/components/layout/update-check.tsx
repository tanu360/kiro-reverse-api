import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  type JSX,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLatest } from "@/hooks/use-latest";
import { announce } from "@/lib/announce";
import {
  compareVersions,
  fetchReleaseReady,
  fetchRemoteVersion,
  versionQuery,
} from "@/lib/api/system";
import type { RemoteVersionJson, VersionResponse } from "@/lib/api/types";
import { updateStatusQuery } from "@/lib/api/update";
import { useT } from "@/lib/i18n";
import { readStorage, writeStorage } from "@/lib/storage";
import { cn, noop } from "@/lib/utils";
import { type SelfUpdate, useSelfUpdateController } from "./self-update";
import { stripV, UpdateDialog } from "./update-dialog";

export const SILENT_CHECK_DELAY_MS = 2000;
const ANNOUNCED_VERSION_KEY = "kiro_update_announced";
export const CHECK_RESULT_MS = 4000;

export type UpdateCheckResult = "upToDate" | "failed";

interface UpdateCheckValue {
  latest: RemoteVersionJson | null;
  checking: boolean;
  checkResult: UpdateCheckResult | null;
  checkNow: (onNewer?: () => void) => void;
  openDialog: () => void;
  current: string;
  selfUpdate: SelfUpdate;
}

const UpdateCheckContext = createContext<UpdateCheckValue | null>(null);

export function UpdateCheckProvider({ children }: { children: ReactNode }): JSX.Element {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [latest, setLatest] = useState<RemoteVersionJson | null>(null);
  const [current, setCurrent] = useState("");
  const [server, setServer] = useState<VersionResponse | undefined>();
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<UpdateCheckResult | null>(null);
  const resultTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const busyRef = useRef(false);
  const mountedRef = useRef(false);
  const openDialog = useCallback(() => {
    setDialogOpen(true);
  }, []);
  const tRef = useLatest(t);

  const lookUp = useCallback(async (): Promise<{ newer: RemoteVersionJson | null }> => {
    const [running, remote] = await Promise.all([
      queryClient.query({ ...versionQuery(), staleTime: "static" }),
      fetchRemoteVersion(),
    ]);
    const { version } = running;
    setCurrent(stripV(version));
    setServer(running);
    let newer = compareVersions(remote.version, version) > 0 ? remote : null;
    // version.json reaches main before release files upload: do not announce until they exist.
    if (newer && !(await fetchReleaseReady(newer.version))) newer = null;
    // Fetch update status before showing the release so the card never opens in the wrong mode.
    if (newer && !running.docker) {
      await queryClient.query(updateStatusQuery(true)).catch(() => undefined);
    }
    if (newer) setLatest(newer);
    return { newer };
  }, [queryClient]);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      lookUp()
        .then(({ newer }) => {
          if (cancelled || !newer) return;
          const version = stripV(newer.version);
          if (readStorage(ANNOUNCED_VERSION_KEY) === version) return;
          writeStorage(ANNOUNCED_VERSION_KEY, version);
          announce(tRef.current("shell.update.availableAnnouncement", { latest: version }));
        })
        .catch(noop);
    }, SILENT_CHECK_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [lookUp, tRef]);

  const showResult = useCallback((result: UpdateCheckResult | null) => {
    if (resultTimer.current) clearTimeout(resultTimer.current);
    resultTimer.current = null;
    setCheckResult(result);
    if (!result) return;
    resultTimer.current = setTimeout(() => {
      resultTimer.current = null;
      setCheckResult(null);
    }, CHECK_RESULT_MS);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (resultTimer.current) clearTimeout(resultTimer.current);
    };
  }, []);

  const checkNow = useCallback(
    (onNewer?: () => void) => {
      if (busyRef.current) return;
      busyRef.current = true;
      showResult(null);
      setChecking(true);
      lookUp()
        .then(
          ({ newer }) => {
            if (!mountedRef.current) return;
            if (newer) {
              onNewer?.();
              openDialog();
              return;
            }
            showResult("upToDate");
            announce(tRef.current("shell.update.upToDate"));
          },
          () => {
            if (!mountedRef.current) return;
            showResult("failed");
            announce(
              tRef.current("text.joinSentences", {
                first: tRef.current("shell.update.checkFailed"),
                second: tRef.current("shell.update.checkFailedDetail"),
              }),
              { assertive: true },
            );
          },
        )
        .finally(() => {
          busyRef.current = false;
          setChecking(false);
        });
    },
    [lookUp, openDialog, showResult, tRef],
  );
  const selfUpdate = useSelfUpdateController({
    target: latest ? stripV(latest.version) : "",
    server,
  });
  const value = useMemo(
    () => ({ latest, checking, checkResult, checkNow, openDialog, current, selfUpdate }),
    [latest, checking, checkResult, checkNow, openDialog, current, selfUpdate],
  );

  return (
    <UpdateCheckContext.Provider value={value}>
      {children}
      <UpdateDialog
        current={current}
        latest={latest}
        onOpenChange={setDialogOpen}
        open={dialogOpen && latest !== null}
        selfUpdate={selfUpdate}
        server={server}
      />
    </UpdateCheckContext.Provider>
  );
}

export function UpdateDot({ className }: { className?: string }): JSX.Element {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "absolute size-2 rounded-full bg-warning outline-2 outline-background",
        className,
      )}
      data-slot="update-dot"
    />
  );
}

export function useUpdateCheck(): UpdateCheckValue {
  const context = useContext(UpdateCheckContext);
  if (!context) throw new Error("useUpdateCheck must be used within an UpdateCheckProvider");
  return context;
}
