import { queryOptions } from "@tanstack/react-query";
import { apiRequest } from "./client";
import { queryKeys } from "./query-keys";
import type {
  FirstRunResponse,
  SessionChallengeResponse,
  SessionCreateResponse,
  SessionTicketResponse,
  SuccessResponse,
} from "./types";

export function createSession(
  password: string,
  remember = false,
): Promise<SessionCreateResponse | SessionChallengeResponse> {
  return apiRequest("/session", { method: "POST", body: { password, remember }, auth: false });
}

export interface SecondFactor {
  code?: string;
  recoveryCode?: string;
}

export function completeSession(
  challenge: string,
  factor: SecondFactor,
  remember = false,
): Promise<SessionCreateResponse> {
  return apiRequest("/session", {
    method: "POST",
    body: { challenge, ...factor, remember },
    auth: false,
  });
}

export function isChallenge(
  res: SessionCreateResponse | SessionChallengeResponse | undefined,
): res is SessionChallengeResponse {
  return Boolean(res && "twoFactorRequired" in res && res.twoFactorRequired && res.challenge);
}

export function deleteSession(): Promise<SuccessResponse> {
  return apiRequest("/session", { method: "DELETE" });
}

export function createTicket(): Promise<SessionTicketResponse> {
  return apiRequest("/session/ticket", { method: "POST" });
}

export function getFirstRun(): Promise<FirstRunResponse> {
  return apiRequest("/first-run", { auth: false });
}

export function firstRunQuery() {
  return queryOptions({
    queryKey: queryKeys.firstRun,
    queryFn: getFirstRun,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}
