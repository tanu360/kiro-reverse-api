"use client";

import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { Children, isValidElement } from "react";
import { useCompactActions } from "@/components/ui/compact-actions";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

export const PRIMARY_FINISH =
  "grain-overlay [--grain-overlay-opacity:0.1] not-disabled:not-aria-disabled:inset-shadow-[0_1px_--theme(--color-white/16%)] [:active,[data-pressed]]:inset-shadow-[0_1px_--theme(--color-black/8%)] [&_svg:not([class*='opacity-'])]:opacity-80";

export const BUTTON_END_ICON = "-me-0.75!";

export const ICON_BUTTON_PULL = {
  icon: {
    start: "-ms-2 sm:-ms-2.5 sm:pointer-coarse:-ms-3",
    end: "-me-2 sm:-me-2.5 sm:pointer-coarse:-me-3",
  },
  "icon-sm": {
    start: "-ms-1.5 sm:-ms-2 sm:pointer-coarse:-ms-2.5",
    end: "-me-1.5 sm:-me-2 sm:pointer-coarse:-me-2.5",
  },
} as const;

export const buttonVariants = cva(
  "[--control-icon-color:currentColor] relative inline-flex shrink-0 cursor-pointer select-none items-center justify-center gap-2 whitespace-nowrap rounded-lg border font-medium text-sm transition-[box-shadow,scale] [&:active:not([aria-haspopup])]:scale-[0.97] before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-lg)-1px)] pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 focus-outline disabled:pointer-events-none disabled:opacity-64 aria-disabled:pointer-events-none aria-disabled:not-aria-busy:opacity-64 aria-busy:cursor-progress [&_svg:not([class*='text-'])]:text-(--control-icon-color) [&_svg:not([class*='size-'])]:size-4 icon-slot [&_svg]:-mx-px [&>[data-slot=button-loading-indicator]~svg]:hidden",
  {
    defaultVariants: {
      size: "default",
      variant: "default",
    },
    variants: {
      size: {
        default:
          "h-8 px-[calc(--spacing(3)-1px)] has-[>svg]:px-[calc(--spacing(2.5)-1px)] sm:h-9 sm:px-[calc(--spacing(4)-1px)] sm:has-[>svg]:px-[calc(--spacing(3)-1px)] sm:pointer-coarse:h-10",
        icon: "size-8 sm:size-9 sm:pointer-coarse:size-10",
        "icon-lg": "size-9 sm:size-10 sm:pointer-coarse:size-11",
        "icon-sm": "size-7 sm:size-8 sm:pointer-coarse:size-9",
        "icon-xs": "size-6 not-in-data-[slot=input-group]:[&_svg:not([class*='size-'])]:size-3",
        lg: "h-10 px-[calc(--spacing(3.5)-1px)] text-control sm:pointer-coarse:h-11",
        sm: "h-7 gap-1.25 px-2.5 text-button-sm has-[>svg]:px-2 [&_svg:not([class*='size-'])]:size-3.5 sm:h-8 sm:gap-1.5 sm:px-[calc(--spacing(3)-1px)] sm:text-sm sm:has-[>svg]:px-[calc(--spacing(2.5)-1px)] sm:[&_svg:not([class*='size-'])]:size-4 sm:pointer-coarse:h-9",
        xs: "h-6 gap-1 px-[calc(--spacing(2)-1px)] text-xs [&_svg:not([class*='size-'])]:size-3",
      },
      variant: {
        default: cn(
          PRIMARY_FINISH,
          "border-primary bg-primary text-primary-foreground hover:border-primary-hover data-pressed:border-primary-hover hover:bg-primary-hover data-pressed:bg-primary-hover",
        ),
        destructive:
          "border-destructive-solid bg-destructive-solid text-destructive-solid-foreground hover:bg-[color-mix(in_oklab,var(--destructive-solid)_88%,var(--color-black))] data-pressed:bg-[color-mix(in_oklab,var(--destructive-solid)_88%,var(--color-black))]",
        danger:
          "border-destructive/24 bg-destructive/8 text-destructive-foreground dark:border-destructive/32 dark:bg-destructive/14 hover:border-destructive-solid data-pressed:border-destructive-solid hover:bg-destructive-solid data-pressed:bg-destructive-solid hover:text-destructive-solid-foreground data-pressed:text-destructive-solid-foreground dark:hover:border-destructive-solid dark:data-pressed:border-destructive-solid dark:hover:bg-destructive-solid dark:data-pressed:bg-destructive-solid",
        lime: "border-[color-mix(in_srgb,var(--sticker-openai-fg)_20%,var(--sticker-openai))] bg-(--sticker-openai) text-(--sticker-openai-fg) hover:bg-[color-mix(in_srgb,var(--sticker-openai-fg)_9%,var(--sticker-openai))] data-pressed:bg-[color-mix(in_srgb,var(--sticker-openai-fg)_9%,var(--sticker-openai))]",
        periwinkle:
          "border-[color-mix(in_srgb,var(--sticker-codex-fg)_20%,var(--sticker-codex))] bg-(--sticker-codex) text-(--sticker-codex-fg) hover:bg-[color-mix(in_srgb,var(--sticker-codex-fg)_9%,var(--sticker-codex))] data-pressed:bg-[color-mix(in_srgb,var(--sticker-codex-fg)_9%,var(--sticker-codex))]",
        peach:
          "border-[color-mix(in_srgb,var(--sticker-claude-fg)_20%,var(--sticker-claude))] bg-(--sticker-claude) text-(--sticker-claude-fg) hover:bg-[color-mix(in_srgb,var(--sticker-claude-fg)_9%,var(--sticker-claude))] data-pressed:bg-[color-mix(in_srgb,var(--sticker-claude-fg)_9%,var(--sticker-claude))]",
        ghost:
          "[--control-icon-color:var(--contrast-muted-foreground)] border-transparent text-foreground hover:bg-accent data-pressed:bg-accent",
        link: "border-transparent text-foreground underline-offset-4 hover:underline data-pressed:underline",
        "link-inline":
          "h-auto whitespace-normal rounded-sm border-0 p-0 text-[length:inherit] text-foreground transition-[color,box-shadow] duration-150 ease-out sm:text-[length:inherit] [&:active:not([aria-haspopup])]:scale-100 hover:text-info-foreground data-pressed:text-info-foreground",
        "link-action":
          "h-auto gap-1 rounded-sm border-0 p-0 text-[length:inherit] text-foreground transition-[color,box-shadow] duration-150 ease-out sm:text-[length:inherit] [&:active:not([aria-haspopup])]:scale-100 hover:text-info-foreground data-pressed:text-info-foreground [&_svg]:mx-0 [&_svg]:transition-transform [&_svg]:duration-150 [&_svg]:ease-out hover:[&_svg]:translate-x-0.5 data-pressed:[&_svg]:translate-x-0.5",
        outline:
          "border-(--neutral-button-border) bg-(--neutral-button) text-foreground hover:bg-(--neutral-button-hover) data-pressed:bg-(--neutral-button-hover)",
        // Not data-popup-open: tooltip triggers get it too once the tooltip shows.
        quiet:
          "border-transparent text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground hover:text-foreground data-pressed:text-foreground",
        "quiet-destructive":
          "border-transparent text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground hover:text-destructive-foreground data-pressed:text-destructive-foreground",
        "quiet-warning":
          "border-transparent text-warning-foreground hover:bg-warning-surface data-pressed:bg-warning-surface aria-pressed:bg-warning-surface aria-expanded:bg-warning-surface",
        "on-primary":
          "border-transparent text-primary-foreground hover:bg-primary-foreground/14 data-pressed:bg-primary-foreground/14",
        "on-primary-danger":
          "border-transparent text-primary-foreground hover:bg-destructive-solid data-pressed:bg-destructive-solid hover:text-destructive-solid-foreground data-pressed:text-destructive-solid-foreground",
        tone: "border-[color-mix(in_oklab,var(--badge-fg,var(--foreground))_45%,transparent)] bg-transparent text-(--badge-fg,var(--foreground)) hover:bg-[color-mix(in_oklab,var(--badge-fg,var(--foreground))_10%,transparent)] data-pressed:bg-[color-mix(in_oklab,var(--badge-fg,var(--foreground))_10%,transparent)]",
        "tone-quiet":
          "border-transparent bg-transparent text-[color-mix(in_oklab,var(--badge-fg,var(--foreground))_70%,transparent)] hover:text-(--badge-fg,var(--foreground)) data-pressed:text-(--badge-fg,var(--foreground))",
        secondary:
          "border-transparent bg-[color-mix(in_oklab,var(--foreground)_7%,transparent)] text-foreground hover:bg-[color-mix(in_oklab,var(--foreground)_11%,transparent)] data-pressed:bg-[color-mix(in_oklab,var(--foreground)_13%,transparent)]",
      },
    },
  },
);

interface ButtonProps extends useRender.ComponentProps<"button"> {
  variant?: VariantProps<typeof buttonVariants>["variant"];
  size?: VariantProps<typeof buttonVariants>["size"];
  loading?: boolean;
  loadingText?: React.ReactNode;
}

function preventWhileLoading(event: React.MouseEvent<HTMLButtonElement>): void {
  event.preventDefault();
}

const COMPACT_SIZE = {
  default: "icon",
  lg: "icon-lg",
  sm: "icon-sm",
  xs: "icon-xs",
} as const satisfies Partial<Record<NonNullable<ButtonProps["size"]>, ButtonProps["size"]>>;

function useCompactContent(
  children: React.ReactNode,
  size: ButtonProps["size"],
  variant: ButtonProps["variant"],
): { children: React.ReactNode; size: ButtonProps["size"]; compacted: boolean } {
  const compact = useCompactActions();
  const textSize = (size ?? "default") as keyof typeof COMPACT_SIZE;
  if (
    !compact ||
    variant === "link-inline" ||
    variant === "link-action" ||
    !(textSize in COMPACT_SIZE)
  ) {
    return { children, size, compacted: false };
  }
  const parts = Children.toArray(children);
  const isText = (part: React.ReactNode): part is string | number =>
    typeof part === "string" || typeof part === "number";
  if (!parts.some(isText) || !parts.some((part) => isValidElement(part))) {
    return { children, size, compacted: false };
  }
  return {
    children: parts.map((part, index) =>
      isText(part) ? (
        // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed children list
        <span className="sr-only" key={`label-${index}`}>
          {part}
        </span>
      ) : (
        part
      ),
    ),
    size: COMPACT_SIZE[textSize],
    compacted: true,
  };
}

export function Button({
  className,
  variant,
  size,
  render,
  children,
  loading = false,
  loadingText,
  onClick,
  "aria-disabled": ariaDisabled,
  ...props
}: ButtonProps): React.ReactElement {
  const typeValue: React.ButtonHTMLAttributes<HTMLButtonElement>["type"] = render
    ? undefined
    : "button";
  const shown = useCompactContent(children, size, variant);

  const defaultProps = {
    children: loading ? (
      <>
        <Spinner aria-hidden="true" data-slot="button-loading-indicator" />
        {loadingText === undefined ? (
          shown.children
        ) : shown.compacted ? (
          <span className="sr-only">{loadingText}</span>
        ) : (
          loadingText
        )}
      </>
    ) : (
      shown.children
    ),
    className: cn(
      buttonVariants({
        className,
        size: variant === "link-inline" || variant === "link-action" ? null : shown.size,
        variant,
      }),
    ),
    "aria-busy": loading || undefined,
    // Loading wins: a caller's aria-disabled of undefined or false must not clear it.
    "aria-disabled": loading ? true : ariaDisabled,
    "data-loading": loading ? "" : undefined,
    "data-slot": "button",
    onClick: loading ? preventWhileLoading : onClick,
    type: typeValue,
  };

  return useRender({
    defaultTagName: "button",
    props: mergeProps<"button">(defaultProps, props),
    render,
  });
}
