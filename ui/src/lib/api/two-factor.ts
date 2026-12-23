import { queryOptions } from "@tanstack/react-query";
import { apiRequest } from "./client";
import { queryKeys } from "./query-keys";

export interface TwoFactorStatus {
  enabled: boolean;
  enabledAt?: number;
  recoveryCodesLeft: number;
  resetByEnv: boolean;
}

export interface TwoFactorSetup {
  secret: string;
  otpauthUrl: string;
  qrSvg: string;
  issuer: string;
  account: string;
  expiresAt: number;
}

interface TwoFactorCodes {
  status: TwoFactorStatus;
  recoveryCodes: string[];
}

export interface TwoFactorProof {
  code?: string;
  recoveryCode?: string;
  password?: string;
}

async function getTwoFactor(): Promise<TwoFactorStatus> {
  const res = await apiRequest<Partial<TwoFactorStatus>>("/two-factor");
  return {
    enabled: res.enabled === true,
    enabledAt: res.enabledAt,
    recoveryCodesLeft: res.recoveryCodesLeft ?? 0,
    resetByEnv: res.resetByEnv === true,
  };
}

export function twoFactorQuery() {
  return queryOptions({ queryKey: queryKeys.settings.twoFactor(), queryFn: getTwoFactor });
}

export function startTwoFactorSetup(): Promise<TwoFactorSetup> {
  return apiRequest("/two-factor/setup", { method: "POST" });
}

export function enableTwoFactor(code: string): Promise<TwoFactorCodes> {
  return apiRequest("/two-factor/enable", { method: "POST", body: { code } });
}

export function disableTwoFactor(proof: TwoFactorProof): Promise<TwoFactorStatus> {
  return apiRequest("/two-factor/disable", { method: "POST", body: proof });
}

export function replaceRecoveryCodes(code: string): Promise<TwoFactorCodes> {
  return apiRequest("/two-factor/recovery-codes", { method: "POST", body: { code } });
}
