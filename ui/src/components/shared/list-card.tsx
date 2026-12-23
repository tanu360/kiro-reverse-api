import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { type JSX, type ReactElement, type ReactNode, useId } from "react";
import { ICON_BUTTON_PULL } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn, placeholderKeys } from "@/lib/utils";

const CARD_OPEN_HOVER = "has-[[data-slot=list-card-open]:hover]:bg-(--card-hover)";
const CARD_SELECTED = "border-ring bg-linear-to-b from-(--row-selected) to-(--row-selected)";
const ROW_CLASS = "relative flex min-w-0 flex-col gap-3 p-4 transition-colors";
const ROW_OPEN_HOVER = "has-[[data-slot=list-card-open]:hover]:bg-(--row-hover)";
const ROW_SELECTED = "bg-(--row-selected)";

// The ::after stretches the hit area; leading and trailing slots must stack above it.
const OPEN_BUTTON = {
  card: "outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:outline-2 focus-visible:after:outline-ring focus-visible:after:outline-solid focus-visible:after:outline-offset-2",
  row: "outline-none after:absolute after:inset-0 focus-visible:after:outline-1 focus-visible:after:outline-ring focus-visible:after:outline-solid focus-visible:after:-outline-offset-1",
} as const;

interface ListCardProps {
  title: ReactNode;
  leading?: ReactNode;
  badge?: ReactNode;
  action?: ReactNode;
  meta?: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
  variant?: "card" | "row";
  selected?: boolean;
  onOpen?: () => void;
  openLabel?: string;
  openDescription?: string;
  className?: string;
  render?: ReactElement;
}

export function ListCard({
  title,
  leading,
  badge,
  action,
  meta,
  footer,
  children,
  variant = "card",
  selected = false,
  onOpen,
  openLabel,
  openDescription,
  className,
  render,
}: ListCardProps): JSX.Element {
  const descriptionId = useId();
  const content = (
    <>
      <div className="flex min-w-0 items-start gap-2" data-slot="list-card-header">
        {leading ? (
          <div className="relative z-1 flex h-6 shrink-0 items-center">{leading}</div>
        ) : null}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
          {onOpen ? (
            <button
              aria-describedby={openDescription ? descriptionId : undefined}
              aria-label={openLabel}
              className={cn(
                "min-w-0 max-w-full cursor-pointer truncate py-0.5 text-left font-medium text-foreground text-sm/5",
                OPEN_BUTTON[variant],
              )}
              data-slot="list-card-open"
              onClick={onOpen}
              type="button"
            >
              {title}
            </button>
          ) : (
            <div className="min-w-0 max-w-full truncate py-0.5 font-medium text-foreground text-sm/5">
              {title}
            </div>
          )}
          {openDescription ? (
            <span hidden id={descriptionId}>
              {openDescription}
            </span>
          ) : null}
          {badge ? <div className="flex shrink-0 items-center">{badge}</div> : null}
        </div>
        {action ? (
          <div
            className={cn("relative z-1 flex h-6 shrink-0 items-center", ICON_BUTTON_PULL.icon.end)}
          >
            {action}
          </div>
        ) : null}
      </div>
      {meta ? (
        <div className="min-w-0 text-meta text-muted-foreground" data-slot="list-card-meta">
          {meta}
        </div>
      ) : null}
      {children}
      {footer ? (
        <div className="relative z-1 mt-auto min-w-0" data-slot="list-card-footer">
          {footer}
        </div>
      ) : null}
    </>
  );

  const state = { "data-selected": selected ? "" : undefined, "data-slot": "list-card" };

  if (variant === "row") {
    return (
      <ListRowShell
        className={cn(onOpen && ROW_OPEN_HOVER, selected && ROW_SELECTED, className)}
        render={render}
        {...state}
      >
        {content}
      </ListRowShell>
    );
  }

  return (
    <Card
      className={cn(
        "min-w-0 transition-colors",
        onOpen && CARD_OPEN_HOVER,
        selected && CARD_SELECTED,
        className,
      )}
      render={render}
      size="sm"
      {...state}
    >
      {content}
    </Card>
  );
}

const SKELETON_LINE = { title: "flex h-6 items-center gap-2", text: "flex h-5 items-center" };
const SKELETON_BODY_WIDTHS = ["w-3/5", "w-2/5", "w-1/2"] as const;

export function ListCardSkeleton({
  variant = "card",
  leading = false,
  action = false,
  meta = true,
  lines = 0,
  meter = false,
  stats = 0,
  className,
}: {
  variant?: "card" | "row";
  leading?: boolean;
  action?: boolean;
  meta?: boolean;
  lines?: number;
  meter?: boolean;
  stats?: number;
  className?: string;
}): JSX.Element {
  const content = (
    <>
      <div className={SKELETON_LINE.title}>
        {leading ? <Skeleton className="size-4 shrink-0" /> : null}
        <Skeleton className="h-4 w-2/3" />
        {action ? <Skeleton className="ms-auto h-5 w-12 shrink-0 rounded-full" /> : null}
      </div>
      {meta ? (
        <div className={SKELETON_LINE.text}>
          <Skeleton className="h-3 w-1/2" />
        </div>
      ) : null}
      {placeholderKeys("line", lines).map((key, index) => (
        <div className={SKELETON_LINE.text} key={key}>
          <Skeleton
            className={cn("h-3.5", SKELETON_BODY_WIDTHS[index % SKELETON_BODY_WIDTHS.length])}
          />
        </div>
      ))}
      {meter ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-3 w-1/3" />
            <Skeleton className="h-3 w-8" />
          </div>
          <Skeleton className="h-1.5 w-full rounded-full" />
        </div>
      ) : null}
      {stats > 0 ? (
        <div
          className="grid gap-3"
          style={{ gridTemplateColumns: `repeat(${String(stats)}, minmax(0, 1fr))` }}
        >
          {placeholderKeys("stat", stats).map((key) => (
            <div className="flex flex-col gap-0.5" key={key}>
              <div className={SKELETON_LINE.text}>
                <Skeleton className="h-3 w-3/5" />
              </div>
              <div className={SKELETON_LINE.text}>
                <Skeleton className="h-3.5 w-4/5" />
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </>
  );

  if (variant === "row") {
    return (
      <div
        aria-hidden="true"
        className={cn("flex min-w-0 flex-col gap-3 p-4", className)}
        data-slot="list-card-skeleton"
      >
        {content}
      </div>
    );
  }
  return (
    <Card
      aria-hidden="true"
      className={cn("min-w-0", className)}
      data-slot="list-card-skeleton"
      size="sm"
    >
      {content}
    </Card>
  );
}

function ListRowShell({ className, render, ...props }: useRender.ComponentProps<"div">) {
  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">({ className: cn(ROW_CLASS, className) }, props),
    render,
  });
}

export const CARD_GRID_CLASS =
  "grid grid-cols-1 gap-2 @2xl:grid-cols-2 *:flex *:*:min-w-0 *:*:flex-1 @2xl:[&>*:last-child:nth-child(odd)]:col-span-2";
