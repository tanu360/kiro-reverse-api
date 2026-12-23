import { useQueryClient } from "@tanstack/react-query";
import { createContext, type JSX, type ReactNode, useContext, useEffect, useState } from "react";
import { useLatest } from "@/hooks/use-latest";
import { API_BASE } from "@/lib/api/client";
import { queryKeys } from "@/lib/api/query-keys";
import { createTicket } from "@/lib/api/session";
import type { AdminEventType } from "@/lib/api/types";
import { useSession } from "@/lib/auth/session";

export type { AdminEventType };

export interface AdminEvent {
  type: AdminEventType;
  payload?: string;
}

export interface EventSourceLike {
  addEventListener(type: string, listener: (event: MessageEvent) => void): void;
  close(): void;
  onerror: ((event: Event) => void) | null;
  onopen: ((event: Event) => void) | null;
}

type AdminEventsStatus = "connecting" | "open" | "closed";

// `account_updated` and `accounts_refreshed` are not listed: Go never publishes them.
const EVENT_TYPES: readonly AdminEventType[] = [
  "hello",
  "observe_tick",
  "backup_created",
  "backup_restored",
  "backup_deleted",
  "accounts_changed",
  "api_keys_changed",
  "settings_changed",
  "stats_reset",
  "account_heal",
  "update_changed",
];

const OBSERVE_DEBOUNCE_MS = 1200;
export const MAX_RECONNECT_DELAY_MS = 30_000;
export const CHANGE_DEBOUNCE_MS = 300;

type ChangeEventType =
  | "backup_deleted"
  | "accounts_changed"
  | "api_keys_changed"
  | "settings_changed"
  | "stats_reset"
  | "update_changed";

// Do not invalidate accounts.all: detail queries call AWS and sweeps change every account.
const CHANGE_INVALIDATIONS: Record<ChangeEventType, readonly (readonly unknown[])[]> = {
  accounts_changed: [
    queryKeys.accounts.list(),
    queryKeys.accounts.duplicates(),
    queryKeys.status,
    queryKeys.observe.overview(),
  ],
  api_keys_changed: [queryKeys.apiKeys.all, queryKeys.settings.tunnel()],
  settings_changed: [
    queryKeys.settings.all,
    queryKeys.accounts.list(),
    queryKeys.observe.overview(),
  ],
  update_changed: [queryKeys.update],
  stats_reset: [
    queryKeys.status,
    queryKeys.observe.all,
    queryKeys.requests.all,
    queryKeys.settings.logRetention(),
    queryKeys.apiKeys.all,
    queryKeys.accounts.forecast(),
    queryKeys.accounts.cacheUsage(),
  ],
  backup_deleted: [queryKeys.backups.all],
};

function isChangeEvent(type: AdminEventType): type is ChangeEventType {
  return Object.hasOwn(CHANGE_INVALIDATIONS, type);
}

type Handler = (event: AdminEvent) => void;
type Registry = Map<AdminEventType, Set<{ current: Handler }>>;

const StatusContext = createContext<AdminEventsStatus>("closed");
const RegistryContext = createContext<Registry | null>(null);

function parsePayload(event: MessageEvent): string | undefined {
  if (typeof event.data !== "string" || !event.data) return undefined;
  try {
    const data: unknown = JSON.parse(event.data);
    if (typeof data !== "object" || data === null) return undefined;
    const { payload } = data as { payload?: unknown };
    return typeof payload === "string" && payload ? payload : undefined;
  } catch {
    return undefined;
  }
}

function defaultEventSource(): ((url: string) => EventSourceLike) | null {
  if (typeof EventSource === "undefined") return null;
  return (url) => new EventSource(url);
}

// EventSource cannot send headers, and each (re)connect needs a fresh single-use ticket.
export function AdminEventsProvider(props: {
  children: ReactNode;
  createEventSource?: (url: string) => EventSourceLike;
  reconnectDelayMs?: number;
}): JSX.Element {
  const { children, createEventSource, reconnectDelayMs = 5000 } = props;
  const queryClient = useQueryClient();
  const token = useSession()?.token ?? null;
  const [status, setStatus] = useState<AdminEventsStatus>("closed");
  const [registry] = useState<Registry>(() => new Map());
  const factoryRef = useLatest(createEventSource);

  useEffect(() => {
    const factory = factoryRef.current ?? defaultEventSource();
    if (!token || !factory) {
      setStatus("closed");
      return;
    }

    let disposed = false;
    const isDisposed = () => disposed;
    let source: EventSourceLike | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let observeTimer: ReturnType<typeof setTimeout> | null = null;
    let failures = 0;
    let observeSeq: string | undefined;
    const changeTimers = new Map<ChangeEventType, ReturnType<typeof setTimeout>>();

    const react = (event: AdminEvent) => {
      if (isChangeEvent(event.type) && !changeTimers.has(event.type)) {
        const type = event.type;
        changeTimers.set(
          type,
          setTimeout(() => {
            changeTimers.delete(type);
            for (const queryKey of CHANGE_INVALIDATIONS[type]) {
              void queryClient.invalidateQueries({ queryKey });
            }
          }, CHANGE_DEBOUNCE_MS),
        );
      }
      if (event.type === "observe_tick" && event.payload !== undefined) {
        if (event.payload === observeSeq) return;
        observeSeq = event.payload;
      }
      switch (event.type) {
        case "hello":
          failures = 0;
          setStatus("open");
          break;
        case "observe_tick":
          if (observeTimer) break;
          observeTimer = setTimeout(() => {
            observeTimer = null;
            void queryClient.invalidateQueries({
              queryKey: queryKeys.observe.all,
              refetchType: "active",
              predicate: (query) => query.meta?.liveRefresh !== false,
            });
          }, OBSERVE_DEBOUNCE_MS);
          break;
        case "backup_created":
          void queryClient.invalidateQueries({
            queryKey: queryKeys.backups.all,
            refetchType: "active",
          });
          break;
        case "backup_restored":
          for (const queryKey of [
            queryKeys.accounts.all,
            queryKeys.settings.all,
            queryKeys.backups.all,
            queryKeys.status,
          ]) {
            void queryClient.invalidateQueries({ queryKey });
          }
          break;
      }
      for (const handler of registry.get(event.type) ?? []) handler.current(event);
    };

    const scheduleReconnect = () => {
      if (disposed || reconnectTimer) return;
      const delay = Math.min(reconnectDelayMs * 2 ** failures, MAX_RECONNECT_DELAY_MS);
      failures += 1;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        void connect();
      }, delay);
    };

    const connect = async () => {
      if (disposed) return;
      setStatus("connecting");
      let ticket: string;
      try {
        ticket = (await createTicket()).ticket;
      } catch {
        if (!isDisposed()) {
          setStatus("closed");
          scheduleReconnect();
        }
        return;
      }
      if (isDisposed()) return;
      const es = factory(`${API_BASE}/events?ticket=${encodeURIComponent(ticket)}`);
      source = es;
      observeSeq = undefined;
      es.onopen = () => {
        if (source !== es) return;
        failures = 0;
        setStatus("open");
      };
      es.onerror = () => {
        es.close();
        if (source !== es) return;
        source = null;
        setStatus("closed");
        scheduleReconnect();
      };
      for (const type of EVENT_TYPES) {
        es.addEventListener(type, (event) => {
          if (source === es) react({ type, payload: parsePayload(event) });
        });
      }
    };

    void connect();

    const retryNow = () => {
      if (disposed || !reconnectTimer || document.visibilityState === "hidden") return;
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
      failures = 0;
      void connect();
    };
    window.addEventListener("online", retryNow);
    document.addEventListener("visibilitychange", retryNow);

    return () => {
      disposed = true;
      window.removeEventListener("online", retryNow);
      document.removeEventListener("visibilitychange", retryNow);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (observeTimer) clearTimeout(observeTimer);
      for (const timer of changeTimers.values()) clearTimeout(timer);
      changeTimers.clear();
      source?.close();
      source = null;
    };
  }, [token, reconnectDelayMs, queryClient, registry, factoryRef]);

  return (
    <RegistryContext.Provider value={registry}>
      <StatusContext.Provider value={token ? status : "closed"}>{children}</StatusContext.Provider>
    </RegistryContext.Provider>
  );
}

export function useAdminEventsStatus(): AdminEventsStatus {
  return useContext(StatusContext);
}

export function useAdminEvent(type: AdminEventType, handler: (event: AdminEvent) => void): void {
  const registry = useContext(RegistryContext);
  const handlerRef = useLatest(handler);

  useEffect(() => {
    if (!registry) return;
    const entry = {
      current: (event: AdminEvent) => {
        handlerRef.current(event);
      },
    };
    let set = registry.get(type);
    if (!set) {
      set = new Set();
      registry.set(type, set);
    }
    set.add(entry);
    return () => {
      set.delete(entry);
    };
  }, [registry, type, handlerRef]);
}
