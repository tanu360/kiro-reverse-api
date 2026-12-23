import { Refresh01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type JSX, type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { CompactOnPhone } from "@/components/ui/compact-actions";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function PageHeader({
  title,
  description,
  actions,
  meta,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  meta?: ReactNode;
}): JSX.Element {
  return (
    <PageHeaderLayout
      actions={actions}
      description={description}
      heading={
        <>
          <h1 className="min-w-0 text-balance font-semibold text-title wrap-anywhere">{title}</h1>
          {meta}
        </>
      }
    />
  );
}

const PHONE_TITLE_MIN = 192;
const PHONE_GAP = 12;

function usePhoneActionsWrap(hasActions: boolean): {
  headerRef: RefObject<HTMLDivElement | null>;
  actionsRef: RefObject<HTMLDivElement | null>;
  wrapped: boolean;
} {
  const headerRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const [wrapped, setWrapped] = useState(false);

  useLayoutEffect(() => {
    const header = headerRef.current;
    const actions = actionsRef.current;
    if (!(hasActions && header && actions) || typeof ResizeObserver === "undefined") return;
    const measure = (): void => {
      const items = Array.from(actions.children) as HTMLElement[];
      const width =
        items.reduce((sum, item) => sum + item.getBoundingClientRect().width, 0) +
        Math.max(0, items.length - 1) * 8;
      setWrapped(width + PHONE_GAP + PHONE_TITLE_MIN > header.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    observer.observe(actions);
    for (const item of Array.from(actions.children)) observer.observe(item);
    return () => {
      observer.disconnect();
    };
  }, [hasActions]);

  return { headerRef, actionsRef, wrapped };
}

export function PageHeaderLayout({
  heading,
  description,
  actions,
  busy,
}: {
  heading: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  busy?: boolean;
}): JSX.Element {
  const { headerRef, actionsRef, wrapped } = usePhoneActionsWrap(Boolean(actions));
  return (
    <div
      aria-busy={busy ? true : undefined}
      className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4 max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:gap-x-3 max-sm:gap-y-1.5"
      ref={headerRef}
    >
      <div className="flex min-w-48 grow basis-0 flex-col gap-1.5 max-sm:contents">
        <div className="flex min-h-8 min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 sm:min-h-9 sm:pointer-coarse:min-h-10 max-sm:col-start-1 max-sm:row-start-1">
          {heading}
        </div>
        {description ? (
          <p className="text-pretty text-muted-foreground text-sm/relaxed max-sm:col-span-2 max-sm:row-start-2">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div
          className={cn(
            "flex max-w-full flex-wrap items-center gap-2 max-sm:col-start-2 max-sm:row-start-1",
            wrapped &&
              (description
                ? "max-sm:col-span-2 max-sm:col-start-1 max-sm:row-start-3 max-sm:mt-2.5"
                : "max-sm:col-span-2 max-sm:col-start-1 max-sm:row-start-2 max-sm:mt-2.5"),
          )}
          data-slot="page-header-actions"
          data-wrapped={wrapped ? "" : undefined}
          ref={actionsRef}
        >
          <CompactOnPhone>{actions}</CompactOnPhone>
        </div>
      ) : null}
    </div>
  );
}

export function RefreshButton({
  fetching,
  onRefresh,
  label,
  variant = "outline",
  size = "default",
}: {
  fetching: boolean;
  onRefresh: () => void;
  label?: string;
  variant?: "outline" | "icon";
  size?: "default" | "sm";
}): JSX.Element {
  const { t } = useT();
  const text = label ?? t("actions.refresh");
  const iconOnly = variant === "icon";
  const button = (
    <Button
      aria-label={iconOnly ? text : undefined}
      data-slot="refresh-button"
      loading={fetching}
      onClick={() => {
        if (!fetching) onRefresh();
      }}
      size={iconOnly ? (size === "sm" ? "icon-sm" : "icon") : size}
      variant={iconOnly ? "quiet" : "secondary"}
    >
      <HugeiconsIcon icon={Refresh01Icon} aria-hidden="true" />
      {iconOnly ? null : text}
    </Button>
  );
  if (!iconOnly) return button;
  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipPopup>{text}</TooltipPopup>
    </Tooltip>
  );
}
