import { noop } from "@/lib/utils";
import { apiRequest } from "./client";
import { isApiError } from "./errors";
import type {
  AddAccountResponse,
  ReloginMismatchBody,
  ReloginOtherAccountBody,
  SuccessResponse,
} from "./types";

const reloginPath = (id: string, action: "confirm" | "discard") =>
  `/accounts/${encodeURIComponent(id)}/relogin/${action}`;

export function confirmRelogin(id: string, pendingId: string): Promise<AddAccountResponse> {
  return apiRequest(reloginPath(id, "confirm"), { method: "POST", body: { pendingId } });
}

export async function discardRelogin(id: string, pendingId: string): Promise<void> {
  // Best effort: the server drops an unconfirmed login by itself after a while.
  await apiRequest<SuccessResponse>(reloginPath(id, "discard"), {
    method: "POST",
    body: { pendingId },
  }).catch(noop);
}

export function reloginMismatch(error: unknown): ReloginMismatchBody | null {
  if (!isApiError(error) || error.status !== 409) return null;
  const body = error.body as Partial<ReloginMismatchBody> | null;
  if (body?.code !== "relogin_identity_mismatch" || typeof body.pendingId !== "string") {
    return null;
  }
  return {
    success: false,
    error: typeof body.error === "string" ? body.error : "",
    code: "relogin_identity_mismatch",
    pendingId: body.pendingId,
    accountId: typeof body.accountId === "string" ? body.accountId : "",
    currentEmail: typeof body.currentEmail === "string" ? body.currentEmail : "",
    incomingEmail: typeof body.incomingEmail === "string" ? body.incomingEmail : "",
    expiresIn: typeof body.expiresIn === "number" ? body.expiresIn : 0,
  };
}

export function reloginOtherAccount(error: unknown): ReloginOtherAccountBody | null {
  if (!isApiError(error) || error.status !== 409) return null;
  const body = error.body as Partial<ReloginOtherAccountBody> | null;
  if (body?.code !== "relogin_other_account") return null;
  return {
    success: false,
    error: typeof body.error === "string" ? body.error : "",
    code: "relogin_other_account",
    accountId: typeof body.accountId === "string" ? body.accountId : "",
    otherAccountId: typeof body.otherAccountId === "string" ? body.otherAccountId : "",
    otherEmail: typeof body.otherEmail === "string" ? body.otherEmail : "",
    saved: body.saved === true,
  };
}
