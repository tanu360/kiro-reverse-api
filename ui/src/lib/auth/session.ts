import { useSyncExternalStore } from "react";
import { ApiError } from "@/lib/api/errors";
import {
  completeSession,
  createSession,
  deleteSession,
  isChallenge,
  type SecondFactor,
} from "@/lib/api/session";
import type { SessionCreateResponse } from "@/lib/api/types";
import { readStorage, writeStorage } from "@/lib/storage";
import { noop } from "@/lib/utils";

export interface Session {
  token: string;
  expiresAt: number;
  remember: boolean;
}

export type SessionChangeReason =
  | "signin"
  | "signout"
  | "expired"
  | "restored"
  | "password-changed";

export const TOKEN_KEY = "kiro_admin_token";
export const TOKEN_EXP_KEY = "kiro_admin_token_exp";
export const REMEMBER_KEY = "kiro_remember";

type Listener = (session: Session | null, reason: SessionChangeReason) => void;

const listeners = new Set<Listener>();
// useSyncExternalStore needs a stable snapshot while storage is unchanged.
let snapshot: Session | null = null;

function notify(session: Session | null, reason: SessionChangeReason): void {
  for (const listener of [...listeners]) listener(session, reason);
}

function removeToken(area: "local" | "session"): void {
  writeStorage(TOKEN_KEY, null, area);
  writeStorage(TOKEN_EXP_KEY, null, area);
}

function readStored(): Session | null {
  let dropped = false;
  let found: Session | null = null;
  for (const area of ["session", "local"] as const) {
    const token = readStorage(TOKEN_KEY, area);
    if (!token) continue;
    const expiresAt = Number.parseInt(readStorage(TOKEN_EXP_KEY, area) ?? "0", 10) || 0;
    if (expiresAt && Date.now() >= expiresAt) {
      removeToken(area);
      dropped = true;
      continue;
    }
    found = { token, expiresAt, remember: area === "local" };
    break;
  }
  if (dropped && !found) {
    // This can run during render, so notify after the current task.
    queueMicrotask(() => {
      notify(null, "expired");
    });
  }
  return found;
}

export function getSession(): Session | null {
  const next = readStored();
  if (
    next &&
    next.token === snapshot?.token &&
    next.expiresAt === snapshot.expiresAt &&
    next.remember === snapshot.remember
  ) {
    return snapshot;
  }
  snapshot = next;
  return snapshot;
}

export function getToken(): string | null {
  return getSession()?.token ?? null;
}

export function isAuthenticated(): boolean {
  return getSession() !== null;
}

export function getRememberPreference(): boolean {
  return readStorage(REMEMBER_KEY) === "1";
}

export function setSession(session: Session, reason: SessionChangeReason = "signin"): void {
  const area = session.remember ? "local" : "session";
  removeToken(session.remember ? "session" : "local");
  writeStorage(TOKEN_KEY, session.token, area);
  writeStorage(TOKEN_EXP_KEY, String(session.expiresAt || 0), area);
  writeStorage(REMEMBER_KEY, session.remember ? "1" : null);
  notify(getSession(), reason);
}

export function clearSession(reason: SessionChangeReason): void {
  removeToken("session");
  removeToken("local");
  snapshot = null;
  notify(null, reason);
}

export function subscribeSession(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function onStorage(event: StorageEvent): void {
  if (event.key !== null && event.key !== TOKEN_KEY) return;
  const previous = snapshot;
  const next = getSession();
  if (next === previous) return;
  notify(next, next ? "signin" : "signout");
}

if (typeof window !== "undefined") window.addEventListener("storage", onStorage);

function subscribeStore(onChange: () => void): () => void {
  return subscribeSession(() => {
    onChange();
  });
}

export function useSession(): Session | null {
  return useSyncExternalStore(subscribeStore, getSession, () => null);
}

type SignInResult =
  | { kind: "signed-in" }
  | { kind: "two-factor"; challenge: string; expiresAt: number };

function storeToken(
  res: SessionCreateResponse | undefined,
  remember: boolean,
  reason: SessionChangeReason,
): void {
  if (!res?.token) throw new ApiError({ status: 401, serverMessage: "Unauthorized", body: res });
  setSession({ token: res.token, expiresAt: res.expiresAt || 0, remember }, reason);
}

async function startSession(
  password: string,
  remember: boolean,
  reason: SessionChangeReason,
): Promise<SignInResult> {
  const res = await createSession(password, remember);
  if (isChallenge(res)) {
    return { kind: "two-factor", challenge: res.challenge, expiresAt: res.expiresAt || 0 };
  }
  storeToken(res, remember, reason);
  return { kind: "signed-in" };
}

export function signIn(password: string, remember: boolean): Promise<SignInResult> {
  return startSession(password, remember, "signin");
}

export async function completeSignIn(
  challenge: string,
  factor: SecondFactor,
  remember: boolean,
): Promise<void> {
  storeToken(await completeSession(challenge, factor, remember), remember, "signin");
}

export async function signOut(): Promise<void> {
  // The browser signs out even when the server cannot be reached.
  if (getToken()) await deleteSession().catch(noop);
  clearSession("signout");
}

let renewal: Promise<void> | null = null;

export function sessionRenewal(): Promise<void> {
  return renewal ?? Promise.resolve();
}

export async function reauthenticate(password: string): Promise<void> {
  const work = (async () => {
    try {
      const result = await startSession(password, getRememberPreference(), "password-changed");
      // With two-factor on, the server keeps this session through the password change.
      if (result.kind === "two-factor") notify(getSession(), "password-changed");
    } catch (error) {
      clearSession("expired");
      throw error;
    }
  })();
  const settled = work.then(
    () => undefined,
    () => undefined,
  );
  renewal = settled;
  try {
    await work;
  } finally {
    if (renewal === settled) renewal = null;
  }
}
