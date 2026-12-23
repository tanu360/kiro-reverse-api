import {
  createContext,
  type JSX,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useLatest } from "@/hooks/use-latest";

interface UnsavedChanges {
  dirty: ReadonlySet<string>;
  isDirty: () => boolean;
  report: (sectionId: string, dirty: boolean) => void;
}

const UnsavedChangesContext = createContext<UnsavedChanges | null>(null);

const UnsavedActionsContext = createContext<Pick<UnsavedChanges, "isDirty" | "report"> | null>(
  null,
);

export function UnsavedChangesProvider({ children }: { children: ReactNode }): JSX.Element {
  const [dirty, setDirty] = useState<ReadonlySet<string>>(() => new Set());
  const dirtyRef = useLatest(dirty);

  const report = useCallback((sectionId: string, isDirty: boolean) => {
    setDirty((prev) => {
      if (prev.has(sectionId) === isDirty) return prev;
      const next = new Set(prev);
      if (isDirty) next.add(sectionId);
      else next.delete(sectionId);
      return next;
    });
  }, []);

  const isDirty = useCallback(() => dirtyRef.current.size > 0, [dirtyRef]);
  const actions = useMemo(() => ({ isDirty, report }), [isDirty, report]);
  const value = useMemo(() => ({ dirty, isDirty, report }), [dirty, isDirty, report]);
  return (
    <UnsavedActionsContext.Provider value={actions}>
      <UnsavedChangesContext.Provider value={value}>{children}</UnsavedChangesContext.Provider>
    </UnsavedActionsContext.Provider>
  );
}

export function useUnsavedChanges(): UnsavedChanges | null {
  return useContext(UnsavedChangesContext);
}

export function useIsDirty(): () => boolean {
  return useContext(UnsavedActionsContext)?.isDirty ?? alwaysClean;
}

function alwaysClean(): boolean {
  return false;
}

export function useReportDirty(sectionId: string | undefined, dirty: boolean): void {
  const report = useContext(UnsavedActionsContext)?.report;
  useEffect(() => {
    if (!report || !sectionId) return;
    report(sectionId, dirty);
  }, [report, sectionId, dirty]);
  useEffect(() => {
    if (!report || !sectionId) return;
    return () => {
      report(sectionId, false);
    };
  }, [report, sectionId]);
}
