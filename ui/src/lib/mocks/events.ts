import type { AdminEventType } from "@/lib/api/types";

type Listener = (type: AdminEventType, payload?: string) => void;

const listeners = new Set<Listener>();

export function onMockEvent(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function publishMockEvent(type: AdminEventType, payload?: string): void {
  for (const listener of listeners) listener(type, payload);
}
