import type { JSX, ReactNode } from "react";
import { cn } from "@/lib/utils";

const VARIANT_CLASS = {
  inline: "inline-code",
  id: "rounded-sm bg-(--code-background) px-1 py-0.5 font-mono text-(--code-foreground) text-meta",
} as const;

export function Code({
  children,
  variant = "inline",
  className,
}: {
  children: ReactNode;
  variant?: "inline" | "id";
  className?: string;
}): JSX.Element {
  return (
    <code className={cn(VARIANT_CLASS[variant], "whitespace-nowrap", className)}>{children}</code>
  );
}
