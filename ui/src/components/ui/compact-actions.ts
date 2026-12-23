import { createContext, createElement, type ReactNode, useContext } from "react";
import { useMediaQuery } from "@/hooks/use-media-query";

export const CompactActionsContext = createContext(false);

export function useCompactActions(): boolean {
  return useContext(CompactActionsContext);
}

// React context crosses portals, so popups must reset compact mode.
export function KeepLabels({ children }: { children: ReactNode }): ReactNode {
  return createElement(CompactActionsContext.Provider, { value: false }, children);
}

export function CompactOnPhone({ children }: { children: ReactNode }): ReactNode {
  const phone = useMediaQuery("max-sm");
  return createElement(CompactActionsContext.Provider, { value: phone }, children);
}
