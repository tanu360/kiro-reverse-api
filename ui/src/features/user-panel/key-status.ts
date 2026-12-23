import { useEffect, useState } from "react";
import { limitReachedReason } from "@/features/api/api-key-form";
import type { UserKey } from "@/lib/api/user-panel";

export type UserKeyStatus =
  | "active"
  | "off"
  | "expired"
  | "tokenLimit"
  | "creditLimit"
  | "callLimit";

// setTimeout's longest delay; a later expiry is left to polling.
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

// Order mirrors proxy/auth.go; a key switched off at its limit reads as that limit.
export function userKeyStatus(key: UserKey, nowSec: number = Date.now() / 1000): UserKeyStatus {
  const limit = limitReachedReason(key);
  const overLimit =
    key.tokenLimit > 0 && key.tokensUsed >= key.tokenLimit ? "tokenLimit" : "creditLimit";
  if (!key.enabled) return limit === "disabled" ? overLimit : "off";
  if (key.expired || (key.expiresAt > 0 && key.expiresAt <= nowSec)) return "expired";
  if (limit === "disabled") return overLimit;
  if (limit === "calls") return "callLimit";
  return "active";
}

export function useRerenderAtExpiry(expiresAt: number): void {
  const [, setPassed] = useState(0);
  useEffect(() => {
    const left = expiresAt * 1000 - Date.now();
    if (expiresAt <= 0 || left < 0 || left > MAX_TIMEOUT_MS) return;
    // Timers may fire a millisecond early, and the expiry must have passed.
    const timer = setTimeout(() => {
      setPassed((n) => n + 1);
    }, left + 50);
    return () => {
      clearTimeout(timer);
    };
  }, [expiresAt]);
}
