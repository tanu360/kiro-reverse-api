"use client";

import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import type { IconSvgElement } from "@hugeicons/react";
import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { IconChip } from "@/components/shared/icon-chip";
import { CompactActionsContext } from "@/components/ui/compact-actions";
import { cn } from "@/lib/utils";

const cardVariants = cva(
  "relative flex flex-col rounded-xl border text-card-foreground *:data-[slot^=card-]:border-border-subtle",
  {
    defaultVariants: {
      divided: false,
      size: "default",
      tone: "default",
    },
    variants: {
      divided: {
        false: "[&>[data-slot=card-header]+[data-slot=card-panel]]:pt-0",
        true: "[&>*+*]:border-border-subtle [&>*+*]:border-t",
      },
      size: {
        default: "",
        sm: "gap-2 p-3",
      },
      tone: {
        default: "border-border bg-card",
        danger:
          "border-destructive/40 bg-error-surface [&>*+*]:border-destructive/24 *:data-[slot^=card-]:border-destructive/24",
      },
    },
  },
);

type CardProps = useRender.ComponentProps<"div"> & VariantProps<typeof cardVariants>;

export function Card({
  className,
  render,
  tone,
  size,
  divided,
  ...props
}: CardProps): React.ReactElement {
  const defaultProps = {
    className: cn(cardVariants({ divided, size, tone }), className),
    "data-divided": divided ? "" : undefined,
    "data-size": size ?? "default",
    "data-slot": "card",
    "data-tone": tone ?? "default",
  };

  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(defaultProps, props),
    render,
  });
}

// Literal class strings: Tailwind only sees classes written out in full.
const HEADER_CLASS = "flex flex-wrap items-start gap-3 p-4";
const HEADING_CLASS =
  "flex min-w-0 flex-1 basis-0 flex-col gap-1 pe-3 max-sm:contents max-sm:[&>:first-child]:min-w-0 max-sm:[&>:first-child]:flex-1 max-sm:[&>:first-child]:basis-0 [&:has(>[data-slot$=-description][data-variant=inline])]:flex-row [&:has(>[data-slot$=-description][data-variant=inline])]:flex-wrap [&:has(>[data-slot$=-description][data-variant=inline])]:items-baseline [&:has(>[data-slot$=-description][data-variant=inline])]:gap-x-2 [&:has(>[data-slot$=-description][data-variant=inline])]:gap-y-0.5";
const TITLE_CLASS =
  "flex min-h-6 min-w-0 items-center gap-2 font-semibold text-foreground text-heading leading-6";
const descriptionVariants = cva(
  "max-sm:order-last max-sm:-mt-2 max-sm:basis-full max-sm:[[data-slot=icon-chip]~[data-slot=card-heading]>&]:ps-10",
  {
    defaultVariants: { variant: "stacked" },
    variants: {
      variant: {
        inline: "text-muted-foreground text-sm",
        stacked: "max-w-2xl text-pretty text-muted-foreground text-xs leading-normal",
      },
    },
  },
);
const ACTION_CLASS =
  "-my-1 ms-auto flex min-h-8 shrink-0 items-center gap-2 sm:-my-2 sm:min-h-10 sm:pointer-coarse:-my-2.5 sm:pointer-coarse:min-h-11";

function compactSignature(header: HTMLElement, action: HTMLElement): string {
  return [
    header.querySelector('[data-slot="card-title"]')?.textContent ?? "",
    action.querySelectorAll(
      'button:not([data-slot="segmented-control"] button), a, [data-slot="segmented-control"]',
    ).length,
    document.documentElement.lang,
    window.matchMedia("(min-width: 40rem)").matches,
  ].join("|");
}

function oneLineWidth(element: HTMLElement, scale: number): number {
  const whiteSpace = element.style.whiteSpace;
  element.style.whiteSpace = "nowrap";
  const range = document.createRange();
  range.selectNodeContents(element);
  const measured = range.getBoundingClientRect().width / scale;
  element.style.whiteSpace = whiteSpace;
  return measured;
}

function roomForActions(header: HTMLElement, action: HTMLElement): number | null {
  if (header.offsetWidth === 0) return null;
  const heading = Array.from(header.children).find(
    (child): child is HTMLElement =>
      child instanceof HTMLElement &&
      child !== action &&
      child.getAttribute("data-slot") !== "icon-chip" &&
      child.getAttribute("data-slot") !== "card-action",
  );
  if (!heading) return null;
  const row =
    heading.firstElementChild instanceof HTMLElement ? heading.firstElementChild : heading;
  const title =
    row.getAttribute("data-slot") === "card-title"
      ? row
      : row.querySelector<HTMLElement>('[data-slot="card-title"]');
  const headerRect = header.getBoundingClientRect();
  const scale = headerRect.width / header.offsetWidth || 1;
  const headerStyle = getComputedStyle(header);
  const headingStyle = getComputedStyle(heading);
  const endPadding =
    headingStyle.display === "contents" ? 0 : parseFloat(headingStyle.paddingRight) || 0;
  const gap = parseFloat(headerStyle.columnGap) || 0;
  const titleWidth = title ? oneLineWidth(title, scale) : 0;
  return (
    (headerRect.right - row.getBoundingClientRect().left) / scale -
    parseFloat(headerStyle.paddingRight) -
    parseFloat(headerStyle.borderRightWidth) -
    titleWidth -
    endPadding -
    gap
  );
}

function useCompactActionsMeasure(): {
  ref: React.RefObject<HTMLDivElement | null>;
  compact: boolean;
} {
  const ref = React.useRef<HTMLDivElement>(null);
  const [compact, setCompact] = React.useState(false);
  const [, rerender] = React.useReducer((count: number) => count + 1, 0);
  const kept = React.useRef({ fullWidth: 0, signature: "" });

  React.useLayoutEffect(() => {
    const action = ref.current;
    const header = action?.parentElement;
    if (!action || !header) return;
    const room = roomForActions(header, action);
    if (room === null) return;
    if (!window.matchMedia("(min-width: 40rem)").matches) {
      setCompact(true);
      return;
    }
    const signature = compactSignature(header, action);
    if (!compact) {
      kept.current = { fullWidth: action.offsetWidth, signature };
      setCompact(kept.current.fullWidth > room + 0.5);
    } else if (signature !== kept.current.signature) {
      setCompact(false);
    } else {
      setCompact(kept.current.fullWidth > room + 0.5);
    }
  });

  React.useLayoutEffect(() => {
    const action = ref.current;
    const header = action?.parentElement;
    if (!action || !header || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => rerender());
    observer.observe(header);
    observer.observe(action);
    const title = header.querySelector('[data-slot="card-title"]');
    if (title) observer.observe(title);
    return () => observer.disconnect();
  }, []);

  return { ref, compact };
}
const PANEL_CLASS =
  "min-w-0 flex-1 p-4 [&:has(>[data-slot=empty])]:flex [&:has(>[data-slot=empty])]:flex-col [&:has(>[data-slot=error-state])]:flex [&:has(>[data-slot=error-state])]:flex-col";
const FOOTER_CLASS =
  "flex flex-wrap items-center justify-between gap-3 p-4 text-meta text-muted-foreground";

function HeaderIcon({
  icon,
  tone,
}: {
  icon: IconSvgElement;
  tone?: "default" | "danger";
}): React.ReactElement {
  return <IconChip className="-my-0.5" icon={icon} tone={tone} />;
}

type HeaderProps = useRender.ComponentProps<"div"> & {
  icon?: IconSvgElement;
  iconTone?: "default" | "danger";
};

export function CardHeader({
  className,
  render,
  icon,
  iconTone,
  children,
  ...props
}: HeaderProps): React.ReactElement {
  const defaultProps = {
    children: (
      <>
        {icon ? <HeaderIcon icon={icon} tone={iconTone} /> : null}
        {children}
      </>
    ),
    className: cn(HEADER_CLASS, className),
    "data-slot": "card-header",
  };

  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(defaultProps, props),
    render,
  });
}

export function CardHeading({
  className,
  render,
  ...props
}: useRender.ComponentProps<"div">): React.ReactElement {
  const defaultProps = {
    className: cn(HEADING_CLASS, className),
    "data-slot": "card-heading",
  };

  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(defaultProps, props),
    render,
  });
}

export function CardTitle({
  className,
  render,
  ...props
}: useRender.ComponentProps<"div">): React.ReactElement {
  const defaultProps = {
    className: cn(TITLE_CLASS, className),
    "data-slot": "card-title",
  };

  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(defaultProps, props),
    render,
  });
}

export function CardDescription({
  className,
  render,
  variant,
  ...props
}: useRender.ComponentProps<"div"> & VariantProps<typeof descriptionVariants>): React.ReactElement {
  const defaultProps = {
    className: cn(descriptionVariants({ variant }), className),
    "data-slot": "card-description",
    "data-variant": variant ?? "stacked",
  };

  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(defaultProps, props),
    render,
  });
}

export function CardAction({
  className,
  render,
  ...props
}: useRender.ComponentProps<"div">): React.ReactElement {
  const { ref, compact } = useCompactActionsMeasure();
  const defaultProps = {
    className: cn(ACTION_CLASS, className),
    "data-slot": "card-action",
    "data-compact": compact ? "" : undefined,
  };

  const element = useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(defaultProps, props),
    ref,
    render,
  });
  return <CompactActionsContext.Provider value={compact}>{element}</CompactActionsContext.Provider>;
}

export function CardPanel({
  className,
  render,
  ...props
}: useRender.ComponentProps<"div">): React.ReactElement {
  const defaultProps = {
    className: cn(PANEL_CLASS, className),
    "data-slot": "card-panel",
  };

  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(defaultProps, props),
    render,
  });
}

export function CardFooter({
  className,
  render,
  ...props
}: useRender.ComponentProps<"div">): React.ReactElement {
  const defaultProps = {
    className: cn(FOOTER_CLASS, "border-t", className),
    "data-slot": "card-footer",
  };

  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(defaultProps, props),
    render,
  });
}
