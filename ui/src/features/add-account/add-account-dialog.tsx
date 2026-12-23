import { useQueryClient } from "@tanstack/react-query";
import { type JSX, useCallback, useEffect, useMemo, useState } from "react";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { useLatest } from "@/hooks/use-latest";
import { refreshAccount } from "@/lib/api/accounts";
import { queryKeys } from "@/lib/api/query-keys";
import type { Account, AddedAccountRef } from "@/lib/api/types";
import { useT } from "@/lib/i18n";
import { useDisplayEmail } from "@/lib/privacy";
import { noop } from "@/lib/utils";
import {
  type FinishOptions,
  type FlowContextValue,
  FlowProvider,
  SavedWarning,
} from "./flow-context";
import { FlowSessions } from "./flow-sessions";
import { ApiKeyFlow } from "./flows/api-key-flow";
import { BuilderIdFlow } from "./flows/builder-id-flow";
import { CookieFlow } from "./flows/cookie-flow";
import { CredentialsFlow } from "./flows/credentials-flow";
import { IamFlow } from "./flows/iam-flow";
import { LocalCacheFlow } from "./flows/local-cache-flow";
import { MicrosoftFlow } from "./flows/microsoft-flow";
import { SsoTokenFlow } from "./flows/sso-token-flow";
import { reloginKeepsOff, reloginMethod } from "./lib/relogin-method";
import { MethodHead, MethodRail, MethodSelect } from "./method-list";

export type AddAccountMethod =
  | "builderid"
  | "iam"
  | "microsoft"
  | "sso"
  | "local"
  | "credentials"
  | "cookie"
  | "apikey";

interface AddAccountDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialMethod?: AddAccountMethod;
  onAdded?: (accountIds: string[]) => void;
  relogin?: Account;
}

const FLOWS: Record<AddAccountMethod, () => JSX.Element> = {
  builderid: BuilderIdFlow,
  iam: IamFlow,
  microsoft: MicrosoftFlow,
  sso: SsoTokenFlow,
  local: LocalCacheFlow,
  credentials: CredentialsFlow,
  cookie: CookieFlow,
  apikey: ApiKeyFlow,
};

export function AddAccountDialog({
  open,
  onOpenChange,
  initialMethod,
  onAdded,
  relogin,
}: AddAccountDialogProps): JSX.Element {
  const { t } = useT("add-account");
  const display = useDisplayEmail();
  const queryClient = useQueryClient();
  const [sessions] = useState(() => new FlowSessions());
  const startMethod = initialMethod ?? (relogin ? reloginMethod(relogin) : "builderid");
  const [method, setMethod] = useState<AddAccountMethod>(startMethod);
  const [flowKey, setFlowKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [footer, setFooter] = useState<HTMLDivElement | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setMethod(startMethod);
      setFlowKey((key) => key + 1);
      setBusy(false);
      setWarning(null);
      setSaved(false);
    }
  }

  useEffect(() => {
    if (!open) return;
    return () => {
      sessions.reset();
    };
  }, [open, sessions]);

  const latestRef = useLatest({ onOpenChange, onAdded, relogin });

  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (!next) sessions.reset();
      latestRef.current.onOpenChange(next);
    },
    [latestRef, sessions],
  );

  const finishAdd = useCallback(
    async (refs: AddedAccountRef[], { keepOpen = false, warning }: FinishOptions = {}) => {
      if (keepOpen || warning) {
        setSaved(true);
        if (warning) {
          sessions.reset({ cancelMicrosoft: false });
          setWarning(warning);
        }
      } else {
        sessions.reset({ cancelMicrosoft: false });
        latestRef.current.onOpenChange(false);
      }
      const ids = refs.map((ref) => ref.id).filter(Boolean);
      latestRef.current.onAdded?.(ids);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.accounts.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.status }),
      ]);
      if (ids.length === 0 || latestRef.current.relogin) return;
      for (const id of ids) {
        await refreshAccount(id).catch(noop);
      }
      await queryClient.invalidateQueries({ queryKey: queryKeys.accounts.all });
    },
    [latestRef, queryClient, sessions],
  );

  const selectMethod = useCallback(
    (next: AddAccountMethod) => {
      sessions.reset();
      setMethod(next);
      setFlowKey((key) => key + 1);
      setBusy(false);
      setWarning(null);
    },
    [sessions],
  );

  const cancel = useCallback(() => {
    handleOpenChange(false);
  }, [handleOpenChange]);

  const context = useMemo<FlowContextValue>(
    () => ({
      sessions,
      finishAdd: (refs, options) => void finishAdd(refs, options),
      setBusy,
      saved,
      cancel,
      footer,
      relogin: relogin ?? null,
    }),
    [sessions, finishAdd, saved, cancel, footer, relogin],
  );

  const Flow = FLOWS[method];
  const target = relogin ? t("relogin.target", { name: display(relogin.email, relogin.id) }) : "";
  const onDialogOpenChange = (next: boolean, details?: { reason?: string }) => {
    if (!next && busy && details?.reason === "escape-key") return;
    handleOpenChange(next);
  };
  return (
    <Dialog disablePointerDismissal={busy} onOpenChange={onDialogOpenChange} open={open}>
      <DialogPopup anchor="top" closeProps={{ disabled: busy }} size="3xl">
        <DialogHeader>
          <DialogTitle>{relogin ? t("relogin.title") : t("title")}</DialogTitle>
          {relogin ? (
            <DialogDescription className="wrap-anywhere">
              {reloginKeepsOff(relogin)
                ? t("common:text.joinSentences", { first: target, second: t("relogin.staysOff") })
                : target}
            </DialogDescription>
          ) : (
            <DialogDescription className="sr-only">{t("description")}</DialogDescription>
          )}
        </DialogHeader>
        <div className="flex min-h-0 flex-1 border-border-subtle border-t sm:h-128 sm:flex-initial">
          <MethodRail busy={busy} method={method} onSelect={selectMethod} />
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <DialogPanel className="in-[[data-slot=dialog-popup]:has([data-slot=dialog-header])]:pt-6">
              <MethodSelect busy={busy} method={method} onSelect={selectMethod} />
              <MethodHead method={method} relogin={Boolean(relogin)} />
              <FlowProvider value={context}>
                {warning ? <SavedWarning text={warning} /> : <Flow key={flowKey} />}
              </FlowProvider>
            </DialogPanel>
          </div>
        </div>
        <DialogFooter>
          <div
            className="contents max-sm:[&>:last-child:nth-child(odd)]:col-span-2"
            ref={setFooter}
          />
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
