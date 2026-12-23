import {
  Fragment,
  type JSX,
  type ReactNode,
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ThemedToken } from "shiki/core";
import { CopyButton } from "@/components/shared/copy-button";
import { type CodeLanguage, highlightCode } from "@/lib/highlight";
import { cn, keyByText, noop } from "@/lib/utils";

function overflowsBox(element: HTMLElement): boolean {
  return element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight;
}

function useScrolls(ref: RefObject<HTMLElement | null>): boolean {
  const [scrolls, setScrolls] = useState(false);
  const measure = useEffectEvent(() => {
    if (ref.current) setScrolls(overflowsBox(ref.current));
  });
  useLayoutEffect(() => {
    measure();
  });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      measure();
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [ref]);
  return scrolls;
}

function useHighlightedLines(
  code: string,
  language: CodeLanguage | undefined,
): ThemedToken[][] | null {
  const [result, setResult] = useState<{
    code: string;
    language: CodeLanguage;
    lines: ThemedToken[][];
  } | null>(null);
  useEffect(() => {
    if (!language) return;
    let live = true;
    highlightCode(code, language).then((lines) => {
      if (live) setResult({ code, language, lines });
    }, noop);
    return () => {
      live = false;
    };
  }, [code, language]);
  return result?.code === code && result.language === language ? result.lines : null;
}

// Shiki's FontStyle.Italic bit.
const ITALIC = 1;

function lineText(line: ThemedToken[]): string {
  return line.map((token) => token.content).join("");
}

export function HighlightedCode({
  code,
  language,
}: {
  code: string;
  language?: CodeLanguage;
}): JSX.Element {
  const lines = useHighlightedLines(code, language);
  return (
    <code>
      {lines
        ? keyByText(lines, lineText).map(({ key, item: line }, index) => (
            <Fragment key={key}>
              {line.map((token) => (
                <span
                  key={token.offset}
                  style={{
                    color: token.color,
                    fontStyle:
                      token.fontStyle !== undefined && token.fontStyle & ITALIC
                        ? "italic"
                        : undefined,
                  }}
                >
                  {token.content}
                </span>
              ))}
              {index < lines.length - 1 ? "\n" : null}
            </Fragment>
          ))
        : code}
    </code>
  );
}

export function CodeBlock({
  code,
  title,
  copyLabel,
  copiedMessage,
  copyValue,
  regionLabel,
  wrap = false,
  language,
  bare = false,
  actions,
  capHeight = false,
  fillHeight = false,
  className,
}: {
  code: string;
  title: string;
  copyLabel: string;
  copiedMessage?: string;
  copyValue?: string;
  regionLabel?: string;
  wrap?: boolean;
  language?: CodeLanguage;
  bare?: boolean;
  actions?: ReactNode;
  capHeight?: boolean;
  fillHeight?: boolean;
  className?: string;
}): JSX.Element {
  const preRef = useRef<HTMLPreElement>(null);
  const scrolls = useScrolls(preRef);
  const preClassName = cn(
    "max-w-full overflow-x-auto p-3 font-mono text-foreground text-meta/relaxed focus-outline-inset",
    wrap && "whitespace-pre-wrap wrap-anywhere",
    (capHeight || fillHeight) && "max-h-72 overflow-y-auto",
    fillHeight && "xl:max-h-none xl:min-h-72 xl:flex-1 xl:basis-0",
  );
  const content = <HighlightedCode code={code} language={language} />;
  return (
    <figure
      className={cn(
        "flex min-w-0 flex-col overflow-hidden bg-surface-inset",
        !bare && "rounded-lg border border-border",
        fillHeight && "xl:min-h-0 xl:flex-1",
        className,
      )}
      data-slot="code-block"
    >
      {bare ? (
        <figcaption className="sr-only">{title}</figcaption>
      ) : (
        <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-2 gap-y-0.5 border-border-subtle border-b bg-surface-2 py-0.5 ps-3 pe-1">
          <figcaption className="min-w-0 truncate font-medium text-meta text-muted-foreground">
            {title}
          </figcaption>
          <div className="ms-auto flex min-w-0 items-center gap-2">
            {actions}
            <CopyButton
              copiedMessage={copiedMessage}
              label={copyLabel}
              size="icon-sm"
              value={copyValue ?? code}
              variant="quiet"
            />
          </div>
        </div>
      )}
      {/* Stays mounted so the measured <pre> is never replaced. */}
      <section
        aria-label={scrolls ? (regionLabel ?? title) : undefined}
        className={cn("min-w-0", fillHeight && "xl:flex xl:min-h-0 xl:flex-1 xl:flex-col")}
      >
        <pre className={preClassName} data-wrap={wrap ? "" : undefined} ref={preRef}>
          {content}
        </pre>
      </section>
    </figure>
  );
}
