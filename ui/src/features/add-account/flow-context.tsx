import { Alert02Icon } from "@hugeicons/core-free-icons";
import {
  createContext,
  type JSX,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
} from "react";
import { createPortal } from "react-dom";
import { NoticeLine } from "@/components/shared/notice-line";
import { Button } from "@/components/ui/button";
import type { Account, AddedAccountRef } from "@/lib/api/types";
import { useT } from "@/lib/i18n";
import type { FlowSessions } from "./flow-sessions";

export interface FinishOptions {
  keepOpen?: boolean;
  warning?: string;
}

export interface FlowContextValue {
  sessions: FlowSessions;
  finishAdd: (refs: AddedAccountRef[], options?: FinishOptions) => void;
  saved: boolean;
  setBusy: (busy: boolean) => void;
  cancel: () => void;
  footer: HTMLElement | null;
  relogin: Account | null;
}

const FlowContext = createContext<FlowContextValue | null>(null);

export const FlowProvider = FlowContext.Provider;

export function useFlow(): FlowContextValue {
  const value = useContext(FlowContext);
  if (!value) throw new Error("useFlow must be used inside the add-account dialog");
  return value;
}

export function useReportBusy(busy: boolean): void {
  const { setBusy } = useFlow();
  useEffect(() => {
    if (!busy) return;
    setBusy(true);
    return () => {
      setBusy(false);
    };
  }, [busy, setBusy]);
}

export function useFormId(): string {
  return `add-account-${useId().replace(/[^\w-]/g, "")}`;
}

export function FlowFooter({ children }: { children?: ReactNode }): JSX.Element | null {
  const { t } = useT("add-account");
  const { footer, cancel, saved } = useFlow();
  if (!footer) return null;
  return createPortal(
    <>
      <Button onClick={cancel} variant="ghost">
        {saved ? t("common:actions.close") : t("cancel")}
      </Button>
      {children}
    </>,
    footer,
  );
}

export function SavedWarning({ text }: { text: string }): JSX.Element {
  const { t } = useT("add-account");
  const { footer, cancel } = useFlow();
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  return (
    <>
      <NoticeLine icon={Alert02Icon} variant="warning">
        {text}
      </NoticeLine>
      {footer
        ? createPortal(
            <Button onClick={cancel} ref={closeRef}>
              {t("common:actions.close")}
            </Button>,
            footer,
          )
        : null}
    </>
  );
}
