import { Fragment, type JSX } from "react";
import { Code } from "@/components/shared/code";

const PLACEHOLDER = /\{(\w+)\}/g;

export function CodeText({
  text,
  code,
}: {
  text: string;
  code: Partial<Record<string, string>>;
}): JSX.Element {
  const parts: JSX.Element[] = [];
  let last = 0;
  for (const match of text.matchAll(PLACEHOLDER)) {
    const value = code[match[1]];
    if (value === undefined) continue;
    parts.push(<Fragment key={`text-${String(last)}`}>{text.slice(last, match.index)}</Fragment>);
    parts.push(<Code key={`code-${String(match.index)}`}>{value}</Code>);
    last = match.index + match[0].length;
  }
  parts.push(<Fragment key={`text-${String(last)}`}>{text.slice(last)}</Fragment>);
  return <>{parts}</>;
}
