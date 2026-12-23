import { useSyncExternalStore } from "react";
import { readStorage, writeStorage } from "@/lib/storage";

export type UserSessionChangeReason = "signed-in" | "signed-out" | "expired";

export const USER_TOKEN_KEY = "kiro_user_token";
export const USER_TOKEN_EXP_KEY = "kiro_user_token_exp";
const USER_REMEMBER_KEY = "kiro_user_remember";

type Listener = (token: string | null, reason: UserSessionChangeReason) => void;

const listeners = new Set<Listener>();

function notify(token: string | null, reason: UserSessionChangeReason): void {
  // Copy: a listener that subscribes during the loop must not see this change.
  for (const listener of Array.from(listeners)) listener(token, reason);
}

function removeToken(area: "local" | "session"): void {
  writeStorage(USER_TOKEN_KEY, null, area);
  writeStorage(USER_TOKEN_EXP_KEY, null, area);
}

function readStored(): string | null {
  let dropped = false;
  for (const area of ["session", "local"] as const) {
    const token = readStorage(USER_TOKEN_KEY, area);
    if (!token) continue;
    const expiresAt = Number.parseInt(readStorage(USER_TOKEN_EXP_KEY, area) ?? "0", 10) || 0;
    if (expiresAt && Date.now() >= expiresAt) {
      removeToken(area);
      dropped = true;
      continue;
    }
    return token;
  }
  // This can run during render, so notify after the current task.
  if (dropped)
    queueMicrotask(() => {
      notify(null, "expired");
    });
  return null;
}

export function getUserToken(): string | null {
  return readStored();
}

export function isUserSignedIn(): boolean {
  return getUserToken() !== null;
}

export function getUserStaySignedIn(): boolean {
  return readStorage(USER_REMEMBER_KEY) === "1";
}

export function setUserToken(token: string, staySignedIn: boolean, expiresAt = 0): void {
  const area = staySignedIn ? "local" : "session";
  removeToken(staySignedIn ? "session" : "local");
  writeStorage(USER_TOKEN_KEY, token, area);
  writeStorage(USER_TOKEN_EXP_KEY, String(expiresAt > 0 ? Math.floor(expiresAt) : 0), area);
  writeStorage(USER_REMEMBER_KEY, staySignedIn ? "1" : null);
  notify(token, "signed-in");
}

export function clearUserToken(reason: UserSessionChangeReason = "signed-out"): void {
  removeToken("session");
  removeToken("local");
  notify(null, reason);
}

export function subscribeUserSession(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function onStorage(event: StorageEvent): void {
  if (event.key !== null && event.key !== USER_TOKEN_KEY) return;
  if (readStorage(USER_TOKEN_KEY, "session")) return;
  const token = getUserToken();
  notify(token, token ? "signed-in" : "signed-out");
}

if (typeof window !== "undefined") window.addEventListener("storage", onStorage);

function subscribeStore(onChange: () => void): () => void {
  return subscribeUserSession(() => {
    onChange();
  });
}

export function useUserToken(): string | null {
  return useSyncExternalStore(subscribeStore, getUserToken, () => null);
}
