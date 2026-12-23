import type { JSX } from "react";
import { useTheme } from "@/components/layout/theme-provider";

export function AppIcon({ size, className }: { size: number; className?: string }): JSX.Element {
  const { resolvedTheme } = useTheme();
  return (
    <img
      alt=""
      className={className}
      height={size}
      src={resolvedTheme === "dark" ? "/icon.webp" : "/icon-light.webp"}
      width={size}
    />
  );
}
