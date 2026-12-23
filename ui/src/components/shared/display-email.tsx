import type { JSX } from "react";
import { TruncatedText } from "@/components/shared/truncated-text";
import { useDisplayEmail } from "@/lib/privacy";

export function DisplayEmail({
  email,
  id,
  className,
}: {
  email?: string;
  id?: string;
  className?: string;
}): JSX.Element {
  const display = useDisplayEmail();
  return <TruncatedText className={className}>{display(email, id)}</TruncatedText>;
}
