import type { JSX, ReactNode } from "react";
import { SkulletProvider } from "skullet/react";
import { useTheme } from "@/components/layout/theme-provider";

const SKELETON_COLORS = { base: "var(--skeleton)", highlight: "var(--skeleton-highlight)" };
const SKELETON_THEME = {
  light: SKELETON_COLORS,
  dark: SKELETON_COLORS,
  radius: "var(--radius-md)",
  animation: "pulse",
  speed: "slow",
} as const;

export function SkeletonThemeProvider({ children }: { children: ReactNode }): JSX.Element {
  const { resolvedTheme } = useTheme();
  return (
    <SkulletProvider mode={resolvedTheme} theme={SKELETON_THEME}>
      {children}
    </SkulletProvider>
  );
}
