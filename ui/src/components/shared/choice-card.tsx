import { type JSX, type ReactNode, useId } from "react";
import { Card } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { cn, placeholderKeys } from "@/lib/utils";

const CHOICE_BASE =
  "flex min-h-11 cursor-pointer items-start gap-3 transition-colors hover:bg-accent has-data-checked:bg-accent has-data-disabled:pointer-events-none has-data-disabled:opacity-64 [&_[data-slot=checkbox]:focus-visible]:outline-none [&_[data-slot=radio]:focus-visible]:outline-none";
const CHOICE_VARIANT = {
  card: "rounded-lg border border-border p-3 has-data-checked:border-ring has-focus-visible:outline-2 has-focus-visible:outline-ring has-focus-visible:outline-offset-2 has-focus-visible:outline-solid",
  row: "w-full px-4 py-3 has-focus-visible:outline-1 has-focus-visible:outline-ring has-focus-visible:-outline-offset-1 has-focus-visible:outline-solid",
} as const;

export function ChoiceCard({
  control,
  title,
  description,
  children,
  variant = "card",
  className,
}: {
  control: (id: string) => ReactNode;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  variant?: "card" | "row";
  className?: string;
}): JSX.Element {
  const controlId = useId();
  const label = (
    <label
      className={cn(CHOICE_BASE, CHOICE_VARIANT[variant], className)}
      data-slot="choice-card"
      data-variant={variant}
      htmlFor={controlId}
    >
      <span className="flex h-5 shrink-0 items-center">{control(controlId)}</span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="wrap-break-word font-medium text-foreground text-sm/5">{title}</span>
        {description ? (
          <span className="text-muted-foreground text-xs leading-normal">{description}</span>
        ) : null}
        {children}
      </span>
    </label>
  );
  return variant === "row" ? <li className="flex">{label}</li> : label;
}

const LIST_CLASS = "divide-y divide-border-subtle";

export function ChoiceList({
  children,
  scroll = false,
  flush = false,
  className,
  "aria-label": ariaLabel,
}: {
  children: ReactNode;
  scroll?: boolean;
  flush?: boolean;
  className?: string;
  "aria-label"?: string;
}): JSX.Element {
  if (flush) {
    return (
      <ul
        aria-label={ariaLabel}
        className={cn("-mx-2 flex flex-col gap-0.5", className)}
        data-flush=""
        data-slot="choice-list"
      >
        {children}
      </ul>
    );
  }
  if (scroll) {
    return (
      <Card className={cn("overflow-hidden", className)} data-slot="choice-list">
        {/* Flex column lets the ScrollArea viewport shrink to the max height and scroll. */}
        <ScrollArea className="flex max-h-72 flex-col" scrollFade>
          <ul aria-label={ariaLabel} className={LIST_CLASS}>
            {children}
          </ul>
        </ScrollArea>
      </Card>
    );
  }
  return (
    <Card
      aria-label={ariaLabel}
      className={cn(LIST_CLASS, "overflow-hidden", className)}
      data-slot="choice-list"
      render={<ul />}
    >
      {children}
    </Card>
  );
}

export function ChoiceListSkeleton({
  label,
  rows = 4,
  description = false,
}: {
  label: string;
  rows?: number;
  description?: boolean;
}): JSX.Element {
  return (
    <Card aria-busy="true" className="overflow-hidden" data-slot="choice-list" role="status">
      <span className="sr-only">{label}</span>
      <ul aria-hidden="true" className={LIST_CLASS}>
        {placeholderKeys("choice", rows).map((row, index) => (
          <li className="flex min-h-11 items-start gap-3 px-4 py-3" key={row}>
            <span className="flex h-5 shrink-0 items-center">
              <Skeleton className="size-4" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-1.5 py-0.5">
              <Skeleton className={cn("h-4", index % 2 === 0 ? "w-2/5" : "w-1/3")} />
              {description ? <Skeleton className="h-3 w-1/4" /> : null}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
