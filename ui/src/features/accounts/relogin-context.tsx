import { createContext, type JSX, type ReactNode, useContext } from "react";
import type { Account } from "@/lib/api/types";

type OpenRelogin = (account: Account) => void;

const ReloginContext = createContext<OpenRelogin | null>(null);

export function ReloginProvider({
  onRelogin,
  children,
}: {
  onRelogin: OpenRelogin;
  children: ReactNode;
}): JSX.Element {
  return <ReloginContext.Provider value={onRelogin}>{children}</ReloginContext.Provider>;
}

export function useOpenRelogin(): OpenRelogin | null {
  return useContext(ReloginContext);
}
