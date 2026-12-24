"use client";

import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import {
  AlertCircleIcon,
  CircleCheckIcon,
  CircleMinusIcon,
  CircleSlashIcon,
  CircleXIcon,
  Clock01Icon,
  PauseCircleIcon,
  Time04Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { cva, type VariantProps } from "class-variance-authority";
import type React from "react";
import { cn } from "@/lib/utils";

export const badgeVariants = cva(
  "relative inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border border-transparent font-medium tabular-nums leading-none transition-[background-color,box-shadow] focus-outline disabled:pointer-events-none disabled:opacity-64 icon-slot [&_svg]:text-(--badge-icon) [button&,a&]:cursor-pointer [button&,a&]:pointer-coarse:after:absolute [button&,a&]:pointer-coarse:after:size-full [button&,a&]:pointer-coarse:after:min-h-11 [button&,a&]:pointer-coarse:after:min-w-11",
  {
    defaultVariants: {
      size: "default",
      tone: "neutral",
      variant: "soft",
    },
    variants: {
      size: {
        sm: "h-5 min-w-5 justify-center px-1.5 text-xs [&_svg:not([class*='size-'])]:size-3",
        default:
          "h-6 px-2.5 text-xs has-[>svg]:px-2 has-[>[data-slot=badge-dot]]:px-2 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='size-'])[data-badge-icon=line]]:size-3.5",
        lg: "h-7 gap-1.5 px-2.5 text-sm has-[>svg]:px-2 [&_svg:not([class*='size-'])]:size-4",
      },
      tone: {
        neutral:
          "[--badge-bg:var(--pill-neutral-bg)] [--badge-disc:var(--pill-neutral)] [--badge-fg:var(--pill-neutral-fg)] [--badge-solid-fg:var(--inverse-foreground)] [--badge-solid:var(--inverse)] [--badge-tint:var(--pill-neutral)]",
        primary:
          "[--badge-bg:var(--pill-primary-bg)] [--badge-disc:var(--pill-primary)] [--badge-fg:var(--pill-primary-fg)] [--badge-solid-fg:var(--primary-foreground)] [--badge-solid:var(--primary)] [--badge-tint:var(--pill-primary)]",
        info: "[--badge-bg:var(--pill-primary-bg)] [--badge-disc:var(--pill-primary)] [--badge-fg:var(--pill-primary-fg)] [--badge-solid-fg:var(--primary-foreground)] [--badge-solid:var(--info)] [--badge-tint:var(--pill-primary)]",
        success:
          "[--badge-bg:var(--pill-success-bg)] [--badge-disc:var(--pill-success)] [--badge-fg:var(--pill-success-fg)] [--badge-solid-fg:var(--card)] [--badge-solid:var(--success-foreground)] [--badge-tint:var(--pill-success)]",
        warning:
          "[--badge-bg:var(--pill-warning-bg)] [--badge-disc:var(--pill-warning)] [--badge-fg:var(--pill-warning-fg)] [--badge-solid-fg:var(--card)] [--badge-solid:var(--warning-foreground)] [--badge-tint:var(--pill-warning)]",
        destructive:
          "[--badge-bg:var(--pill-error-bg)] [--badge-disc:var(--pill-error)] [--badge-fg:var(--pill-error-fg)] [--badge-solid-fg:var(--destructive-solid-foreground)] [--badge-solid:var(--destructive-solid)] [--badge-tint:var(--pill-error)]",
      },
      variant: {
        soft: "bg-(--badge-bg) text-(--badge-fg) [--badge-dot:var(--badge-disc)] [--badge-glyph:var(--pill-glyph)] [--badge-icon:var(--badge-fg)] [button&,a&]:hover:bg-[color-mix(in_srgb,var(--badge-tint)_20%,transparent)] dark:[button&,a&]:hover:bg-[color-mix(in_srgb,var(--badge-tint)_28%,transparent)]",
        "soft-outline":
          "border-[color-mix(in_srgb,var(--badge-tint)_32%,transparent)] bg-(--badge-bg) text-(--badge-fg) [--badge-dot:var(--badge-disc)] [--badge-glyph:var(--pill-glyph)] [--badge-icon:var(--badge-fg)] dark:border-[color-mix(in_srgb,var(--badge-tint)_36%,transparent)] [button&,a&]:hover:bg-[color-mix(in_srgb,var(--badge-tint)_20%,transparent)]",
        solid:
          "grain-overlay [--grain-overlay-opacity:0.1] bg-(--badge-solid) text-(--badge-solid-fg) [--badge-dot:var(--badge-solid-fg)] [--badge-glyph:var(--badge-solid)] [--badge-icon:var(--badge-solid-fg)] [button&,a&]:hover:opacity-90",
        quiet:
          "gap-1.5 bg-transparent px-0 text-muted-foreground has-[>svg]:px-0 has-[>[data-slot=badge-dot]]:px-0 [--badge-dot:var(--badge-disc)] [--badge-glyph:var(--pill-glyph)] [--badge-icon:var(--badge-disc)] [button&,a&]:hover:text-foreground",
        outline:
          "border-field-border bg-field text-foreground [--badge-dot:var(--badge-disc)] [--badge-glyph:var(--pill-glyph)] [--badge-icon:var(--badge-disc)] [button&,a&]:hover:bg-field-hover",
      },
    },
  },
);

export type BadgeTone = NonNullable<VariantProps<typeof badgeVariants>["tone"]>;
type BadgeVariant = NonNullable<VariantProps<typeof badgeVariants>["variant"]>;

export interface BadgeProps extends useRender.ComponentProps<"span"> {
  tone?: BadgeTone;
  variant?: BadgeVariant;
  size?: VariantProps<typeof badgeVariants>["size"];
  icon?: IconSvgElement;
  dot?: boolean;
  live?: boolean;
}

function BadgeDot({ live = false }: { live?: boolean }): React.ReactElement {
  return (
    <span aria-hidden="true" className="relative flex size-1.5 shrink-0" data-slot="badge-dot">
      {live ? (
        <span className="absolute inset-0 rounded-full bg-(--badge-dot) opacity-60 animate-ping" />
      ) : null}
      <span className="relative size-1.5 rounded-full bg-(--badge-dot)" />
    </span>
  );
}

// The disc style fills an icon's first shape, so it suits only an icon drawn inside a circle.
const DISC_ICONS: ReadonlySet<IconSvgElement> = new Set([
  AlertCircleIcon,
  CircleCheckIcon,
  CircleMinusIcon,
  CircleSlashIcon,
  CircleXIcon,
  Clock01Icon,
  PauseCircleIcon,
  Time04Icon,
]);

export function BadgeIcon({ icon: Icon }: { icon: IconSvgElement }): React.ReactElement {
  return (
    <HugeiconsIcon
      icon={Icon}
      aria-hidden="true"
      data-badge-icon={DISC_ICONS.has(Icon) ? "disc" : "line"}
    />
  );
}

export function Badge({
  className,
  tone,
  variant,
  size,
  icon,
  dot = false,
  live = false,
  render,
  children,
  ...props
}: BadgeProps): React.ReactElement {
  const leading: React.ReactNode =
    dot || live ? <BadgeDot live={live} /> : icon ? <BadgeIcon icon={icon} /> : null;
  const defaultProps = {
    className: cn(badgeVariants({ className, size, tone, variant })),
    "data-slot": "badge",
    children: leading ? (
      <>
        {leading}
        {children}
      </>
    ) : (
      children
    ),
  };

  return useRender({
    defaultTagName: "span",
    props: mergeProps<"span">(defaultProps, props),
    render,
  });
}
