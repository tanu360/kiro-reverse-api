import { cva, type VariantProps } from "class-variance-authority";
import type React from "react";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const statusDotVariants = cva("relative inline-flex shrink-0 rounded-full", {
  defaultVariants: {
    size: "md",
    tone: "muted",
  },
  variants: {
    size: {
      sm: "size-1.5",
      md: "size-2",
    },
    tone: {
      success: "bg-success",
      warning: "bg-warning",
      destructive: "bg-destructive",
      muted: "bg-muted-foreground",
      primary: "bg-primary",
    },
  },
});

type StatusDotProps = Omit<React.ComponentProps<"span">, "children"> &
  VariantProps<typeof statusDotVariants> & {
    ping?: boolean;
    label?: string;
  };

export function StatusDot({
  size,
  tone,
  ping = false,
  label,
  className,
  ...props
}: StatusDotProps): React.ReactElement {
  const classes = cn(statusDotVariants({ size, tone }), className);
  const pulse = ping ? (
    <span
      aria-hidden="true"
      className="absolute inset-0 rounded-full bg-inherit opacity-75 animate-ping"
    />
  ) : null;
  if (!label) {
    return (
      <span
        aria-hidden="true"
        className={classes}
        data-slot="status-dot"
        data-tone={tone ?? "muted"}
        {...props}
      >
        {pulse}
      </span>
    );
  }
  const dot = (
    <span
      aria-label={label}
      className={classes}
      data-slot="status-dot"
      data-tone={tone ?? "muted"}
      role="img"
      {...props}
    >
      {pulse}
    </span>
  );
  return (
    <Tooltip>
      <TooltipTrigger render={dot} />
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  );
}
