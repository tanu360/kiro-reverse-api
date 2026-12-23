import type { ComponentProps, JSX } from "react";

export function ExternalLink({
  children,
  rel = "noopener noreferrer",
  ...props
}: ComponentProps<"a">): JSX.Element {
  return (
    <a rel={rel} target="_blank" {...props}>
      {children}
    </a>
  );
}
