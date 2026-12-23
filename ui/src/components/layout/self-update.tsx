import {
  Alert02Icon,
  CircleArrowDown01Icon,
  ReloadIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type JSX, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { useLatest } from "@/hooks/use-latest";
import { announce } from "@/lib/announce";
import { queryKeys } from "@/lib/api/query-keys";
import { errorMessage } from "@/lib/api/server-errors";
import type { VersionResponse } from "@/lib/api/types";
import {
  restartAndWait,
  startUpdate,
  type UpdateStatus,
  updateErrorText,
  updateStatusQuery,
} from "@/lib/api/update";
import { type TFunction, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export type SelfUpdatePhase =
  | "idle"
  | "starting"
  | "downloading"
  | "ready"
  | "restarting"
  | "error";

// A ready release older than target reads as idle: a restart would run the older one.
export function serverPhase(status: UpdateStatus | undefined, target: string): SelfUpdatePhase {
  const state = status?.state ?? "idle";
  if (state === "ready" && status?.version && status.version !== target) return "idle";
  return state;
}

export interface SelfUpdate {
  status: UpdateStatus | undefined;
  available: boolean;
  target: string;
  phase: SelfUpdatePhase;
  error?: string;
  start: () => void;
  restart: () => void;
  confirmRestart: () => void;
}

export function useSelfUpdateController({
  target,
  server,
}: {
  target: string;
  server: VersionResponse | undefined;
}): SelfUpdate {
  const { t } = useT();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const enabled = Boolean(target && server && !server.docker);
  const { data: status } = useQuery(updateStatusQuery(enabled));
  const [restarting, setRestarting] = useState(false);
  const [restartFailure, setRestartFailure] = useState<{ target: string; message: string }>();
  const tRef = useLatest(t);

  const begin = useMutation({
    mutationFn: startUpdate,
    onSuccess: (next) => queryClient.setQueryData(queryKeys.update, next),
  });
  // useMutation returns a new object each render; only its mutate is stable.
  const download = begin.mutate;

  const restart = useCallback(() => {
    setRestartFailure(undefined);
    setRestarting(true);
    announce(tRef.current("shell.update.restarting"));
    restartAndWait(target).then(
      () => {
        window.location.reload();
      },
      (error: unknown) => {
        setRestarting(false);
        setRestartFailure({
          target,
          message:
            error instanceof Error && error.message === "timeout"
              ? tRef.current("shell.update.restartTimeout")
              : errorMessage(error, tRef.current),
        });
        void queryClient.invalidateQueries({ queryKey: queryKeys.update });
      },
    );
  }, [queryClient, target, tRef]);

  const confirmRestart = useCallback(() => {
    void confirm({
      title: tRef.current("shell.update.restartConfirmTitle", { latest: target }),
      description: tRef.current("shell.update.restartNote"),
      confirmLabel: tRef.current("shell.update.restart"),
    }).then((ok) => {
      if (ok) restart();
    });
  }, [confirm, restart, target, tRef]);

  const onServer = serverPhase(status, target);
  // A failure or a pending start for an older release says nothing about this one.
  const beginsTarget = begin.variables === target;
  const startFailed = beginsTarget && begin.isError && onServer === "idle";
  const restartError = restartFailure?.target === target ? restartFailure.message : undefined;
  const phase: SelfUpdatePhase = restarting
    ? "restarting"
    : restartError || startFailed
      ? "error"
      : beginsTarget && begin.isPending
        ? "starting"
        : onServer;
  const startError = startFailed ? errorMessage(begin.error, t) : undefined;
  const error = restartError ?? startError ?? (status ? updateErrorText(status, t) : undefined);

  const previous = useRef(phase);
  useEffect(() => {
    const was = previous.current;
    previous.current = phase;
    if (phase === "ready" && (was === "starting" || was === "downloading")) {
      announce(tRef.current("shell.update.readyAnnouncement", { latest: target }));
    } else if (
      phase === "error" &&
      (was === "starting" || was === "downloading" || was === "restarting")
    ) {
      announce(error ?? tRef.current("shell.update.failedTitle"), { assertive: true });
    }
  }, [phase, target, error, tRef]);

  return useMemo(
    () => ({
      status,
      available: Boolean(enabled && status?.supported),
      target,
      phase,
      error,
      start: () => {
        setRestartFailure(undefined);
        announce(t("shell.update.downloading"));
        download(target);
      },
      restart,
      confirmRestart,
    }),
    [status, enabled, target, phase, error, download, restart, confirmRestart, t],
  );
}

const RING_RADIUS = 14;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

export function UpdateStatusIcon({
  phase,
  progress,
}: {
  phase: SelfUpdatePhase;
  progress?: number;
}): JSX.Element {
  if (phase === "restarting" || phase === "starting") {
    return <Spinner aria-hidden="true" className="size-4" />;
  }
  if (phase === "error")
    return <HugeiconsIcon aria-hidden="true" className="size-4" icon={Alert02Icon} />;
  if (phase === "ready") {
    return (
      <span aria-hidden="true" className="relative grid size-4 place-items-center">
        <HugeiconsIcon className="size-4" icon={ReloadIcon} />
        <span className="absolute -right-1 -bottom-1 grid size-2.5 place-items-center rounded-full bg-foreground text-background outline-2 outline-background">
          <HugeiconsIcon className="size-2" icon={Tick02Icon} strokeWidth={3} />
        </span>
      </span>
    );
  }
  if (phase === "downloading") {
    const offset = RING_LENGTH * (1 - Math.min(100, Math.max(0, progress ?? 0)) / 100);
    return (
      <span aria-hidden="true" className="relative grid size-8 place-items-center">
        <svg
          aria-hidden="true"
          className="absolute inset-0 size-full -rotate-90"
          viewBox="0 0 32 32"
        >
          <circle
            cx="16"
            cy="16"
            fill="none"
            r={RING_RADIUS}
            stroke="currentColor"
            strokeOpacity={0.22}
            strokeWidth={1.5}
          />
          <circle
            className="transition-[stroke-dashoffset] duration-300 ease-out motion-reduce:transition-none"
            cx="16"
            cy="16"
            fill="none"
            r={RING_RADIUS}
            stroke="currentColor"
            strokeDasharray={RING_LENGTH}
            strokeDashoffset={offset}
            strokeLinecap="round"
            strokeWidth={1.5}
          />
        </svg>
        <HugeiconsIcon className="size-4" icon={CircleArrowDown01Icon} />
      </span>
    );
  }
  return (
    <span aria-hidden="true" className="relative grid size-4 place-items-center">
      <HugeiconsIcon className="size-4" icon={CircleArrowDown01Icon} />
      <span className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-warning outline-2 outline-background" />
    </span>
  );
}

export function updateButtonAction(
  update: SelfUpdate,
  t: TFunction,
): { label: string; run?: () => void } {
  switch (update.phase) {
    case "downloading":
      return {
        label:
          update.status?.progress === undefined
            ? t("shell.update.downloading")
            : t("shell.update.statusDownloading", { percent: update.status.progress }),
      };
    case "starting":
      return { label: t("shell.update.downloading") };
    case "ready":
      return { label: t("shell.update.restart"), run: update.confirmRestart };
    case "restarting":
      return { label: t("shell.update.restarting") };
    case "error":
      return { label: t("shell.update.retry"), run: update.start };
    default:
      return { label: t("shell.update.download"), run: update.start };
  }
}

export function UpdateStatusButton({
  update,
  className,
}: {
  update: SelfUpdate;
  className?: string;
}): JSX.Element {
  const { t } = useT();
  const action = updateButtonAction(update, t);
  const button = (
    <button
      aria-disabled={action.run ? undefined : true}
      aria-label={action.label}
      className={cn(
        "inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-sidebar-control-surface text-sidebar-foreground transition-colors focus-outline",
        action.run ? "cursor-pointer hover:bg-sidebar-row-hover" : "cursor-default",
        update.phase === "error" && "text-destructive-foreground",
        className,
      )}
      data-phase={update.phase}
      data-slot="update-status-button"
      onClick={() => action.run?.()}
      type="button"
    >
      <UpdateStatusIcon phase={update.phase} progress={update.status?.progress} />
    </button>
  );
  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipPopup>{action.label}</TooltipPopup>
    </Tooltip>
  );
}
