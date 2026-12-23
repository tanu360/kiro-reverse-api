import { useCallback, useState } from "react";

export function isEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => isEqual(item, b[i]));
  }
  const aRecord = a as Record<string, unknown>;
  const bRecord = b as Record<string, unknown>;
  const aKeys = Object.keys(aRecord).filter((key) => aRecord[key] !== undefined);
  const bKeys = Object.keys(bRecord).filter((key) => bRecord[key] !== undefined);
  return aKeys.length === bKeys.length && aKeys.every((key) => isEqual(aRecord[key], bRecord[key]));
}

interface DraftState<T> {
  base: T;
  draft: T;
  seen: T;
  serverChanged: boolean;
}

export function initialDraftState<T>(server: T): DraftState<T> {
  return { base: server, draft: server, seen: server, serverChanged: false };
}

export function receiveServer<T>(
  state: DraftState<T>,
  server: T,
  equal: (a: T, b: T) => boolean,
): DraftState<T> {
  if (equal(state.seen, server)) return state;
  if (equal(state.draft, state.base)) return initialDraftState(server);
  return { ...state, seen: server, serverChanged: true };
}

export interface Draft<T> {
  value: T;
  saved: T;
  set: (next: T | ((prev: T) => T)) => void;
  dirty: boolean;
  serverChanged: boolean;
  reload: () => void;
  commit: (saved: T) => void;
}

export function useDraft<T>(server: T, equal: (a: T, b: T) => boolean = isEqual): Draft<T> {
  const [state, setState] = useState<DraftState<T>>(() => initialDraftState(server));

  let current = state;
  const next = receiveServer(state, server, equal);
  if (next !== state) {
    current = next;
    setState(next);
  }

  const set = useCallback((value: T | ((prev: T) => T)) => {
    setState((prev) => ({
      ...prev,
      draft: typeof value === "function" ? (value as (prev: T) => T)(prev.draft) : value,
    }));
  }, []);

  const reload = useCallback(() => {
    setState((prev) => initialDraftState(prev.seen));
  }, []);

  const commit = useCallback((saved: T) => {
    // Keep `seen`, so the server's saved copy (maybe normalised) still replaces the draft.
    setState((prev) => ({ ...prev, base: saved, draft: saved, serverChanged: false }));
  }, []);

  const dirty = !equal(current.draft, current.base);
  return {
    value: current.draft,
    saved: current.base,
    set,
    dirty,
    serverChanged: dirty && current.serverChanged,
    reload,
    commit,
  };
}
