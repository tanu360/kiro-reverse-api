import { createContext, type JSX, type ReactNode, useContext, useMemo } from "react";
import { ActionError } from "@/components/shared/action-error";

export interface AccountFailure {
  error: unknown;
  message?: string;
  retry?: () => void;
  target?: () => HTMLElement | null | undefined;
  accountId?: string;
  accountIds?: readonly string[];
}

export type ReportAccountFailure = (failure: AccountFailure | null) => void;

interface FailurePlace {
  report: ReportAccountFailure;
  fallbackFocus: () => HTMLElement | null | undefined;
}

const FailureContext = createContext<FailurePlace | null>(null);

export function AccountFailureProvider({
  report,
  fallbackFocus,
  children,
}: FailurePlace & { children: ReactNode }): JSX.Element {
  const value = useMemo(() => ({ report, fallbackFocus }), [report, fallbackFocus]);
  return <FailureContext.Provider value={value}>{children}</FailureContext.Provider>;
}

export function useAccountFailurePlace(): FailurePlace | null {
  return useContext(FailureContext);
}

// The table and the cards both render, with one of them hidden.
function isShown(element: HTMLElement): boolean {
  return (
    element.isConnected &&
    (typeof element.checkVisibility !== "function" || element.checkVisibility())
  );
}

function focusFailureTarget(
  failure: AccountFailure,
  fallbackFocus: () => HTMLElement | null | undefined,
): void {
  const own = failure.target?.();
  (own && isShown(own) ? own : fallbackFocus())?.focus();
}

export function AccountFailureNotice({
  failure,
  report,
  fallbackFocus,
}: FailurePlace & { failure: AccountFailure }): JSX.Element {
  const { retry } = failure;
  return (
    <ActionError
      error={failure.error}
      message={failure.message}
      onDismiss={() => {
        focusFailureTarget(failure, fallbackFocus);
        report(null);
      }}
      onRetry={
        retry
          ? () => {
              focusFailureTarget(failure, fallbackFocus);
              report(null);
              retry();
            }
          : undefined
      }
    />
  );
}
