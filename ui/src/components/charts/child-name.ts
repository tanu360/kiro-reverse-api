import type { ReactElement } from "react";

export function chartChildName(child: ReactElement): string {
  if (typeof child.type !== "function") return "";
  const { displayName, name } = child.type as { displayName?: string; name: string };
  return displayName ?? name;
}
