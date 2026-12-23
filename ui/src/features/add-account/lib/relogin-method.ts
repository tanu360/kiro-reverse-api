import { authKey } from "@/features/accounts/account-model";
import type { Account } from "@/lib/api/types";
import { nonEmpty } from "@/lib/utils";
import type { AddAccountMethod } from "../add-account-dialog";
import type { LocalProvider } from "./local-cache";

export type CookieProvider = "Google" | "Github";

export function reloginMethod(account: Pick<Account, "provider" | "authMethod">): AddAccountMethod {
  switch (authKey(account)) {
    case "builderId":
      return "builderid";
    case "enterprise":
      return "iam";
    case "microsoft":
      return "microsoft";
    case "social":
    case "google":
    case "github":
      return "cookie";
    case "apiKey":
      return "apikey";
    default:
      return "credentials";
  }
}

export function reloginCookieProvider(account: Pick<Account, "provider"> | null): CookieProvider {
  return account?.provider.toLowerCase() === "github" ? "Github" : "Google";
}

export function reloginRegion(account: Pick<Account, "region"> | null): string {
  return nonEmpty(account?.region) ?? "us-east-1";
}

const LOCAL_PROVIDERS_BY_AUTH: Partial<Record<string, LocalProvider>> = {
  builderId: "BuilderId",
  enterprise: "Enterprise",
  microsoft: "Microsoft",
  social: "Google",
  google: "Google",
  github: "Github",
};

export function reloginLocalProvider(
  account: Pick<Account, "provider" | "authMethod"> | null,
): LocalProvider {
  return (account ? LOCAL_PROVIDERS_BY_AUTH[authKey(account)] : undefined) ?? "BuilderId";
}

export function reloginKeepsOff(
  account: Pick<Account, "enabled" | "silent" | "banStatus">,
): boolean {
  return account.silent || (!account.enabled && account.banStatus !== "BANNED");
}
