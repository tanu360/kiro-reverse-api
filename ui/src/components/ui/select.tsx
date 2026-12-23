"use client";

import { Select as SelectPrimitive } from "@base-ui/react/select";
import { ChevronDownIcon, ChevronUpIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { KeepLabels } from "@/components/ui/compact-actions";
import { withMarqueeText } from "@/components/ui/marquee-text";
import {
  CheckedDot,
  POPUP_CHECK_ROW_CLASS,
  POPUP_INDICATOR_CLASS,
  POPUP_ROW_CLASS,
  POPUP_ROW_META_CLASS,
} from "@/components/ui/popup-row";
import { cn } from "@/lib/utils";

export const Select: typeof SelectPrimitive.Root = SelectPrimitive.Root;

export const selectTriggerVariants = cva(
  "relative inline-flex cursor-pointer select-none items-center justify-between gap-2 rounded-lg border border-field-border bg-field text-left text-sm text-foreground outline-none transition-[background-color,border-color] duration-150 hover:bg-field-hover focus-visible:border-field-border-focus focus-visible:bg-field-focus data-popup-open:bg-field-hover data-disabled:pointer-events-none data-disabled:opacity-64 aria-invalid:border-destructive/36 focus-visible:aria-invalid:border-destructive/64 pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground icon-slot",
  {
    defaultVariants: {
      fit: "field",
      size: "default",
    },
    variants: {
      fit: {
        content: "w-fit",
        field: "w-full min-w-0",
      },
      size: {
        // A trigger is a button, so iOS never zooms it; it does not need 16 px phone text.
        default: "min-h-8 px-[calc(--spacing(3)-1px)] sm:min-h-9 sm:pointer-coarse:min-h-10",
        lg: "min-h-10 px-[calc(--spacing(3)-1px)] text-control sm:pointer-coarse:min-h-11",
        sm: "min-h-7 gap-1.5 px-[calc(--spacing(2.5)-1px)] sm:min-h-8 sm:pointer-coarse:min-h-9",
      },
    },
  },
);

export const selectTriggerIconClassName = "-me-0.75 size-4 shrink-0";

export function SelectTrigger({
  className,
  size = "default",
  fit = "field",
  children,
  ...props
}: SelectPrimitive.Trigger.Props & VariantProps<typeof selectTriggerVariants>): React.ReactElement {
  return (
    <SelectPrimitive.Trigger
      className={cn(selectTriggerVariants({ fit, size }), className)}
      data-slot="select-trigger"
      {...props}
    >
      {children}
      <SelectPrimitive.Icon data-slot="select-icon">
        <HugeiconsIcon icon={ChevronDownIcon} className={selectTriggerIconClassName} />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

export function SelectValue({
  className,
  ...props
}: SelectPrimitive.Value.Props): React.ReactElement {
  return (
    <SelectPrimitive.Value
      className={cn("flex-1 truncate data-placeholder:text-placeholder", className)}
      data-slot="select-value"
      {...props}
    />
  );
}

export function SelectPopup({
  className,
  children,
  side = "bottom",
  sideOffset = 4,
  align = "start",
  alignOffset = 0,
  alignItemWithTrigger = true,
  anchor,
  collisionPadding = 16,
  portalProps,
  fit = "field",
  ...props
}: SelectPrimitive.Popup.Props & {
  portalProps?: SelectPrimitive.Portal.Props;
  collisionPadding?: SelectPrimitive.Positioner.Props["collisionPadding"];
  fit?: "field" | "content";
  side?: SelectPrimitive.Positioner.Props["side"];
  sideOffset?: SelectPrimitive.Positioner.Props["sideOffset"];
  align?: SelectPrimitive.Positioner.Props["align"];
  alignOffset?: SelectPrimitive.Positioner.Props["alignOffset"];
  alignItemWithTrigger?: SelectPrimitive.Positioner.Props["alignItemWithTrigger"];
  anchor?: SelectPrimitive.Positioner.Props["anchor"];
}): React.ReactElement {
  return (
    <SelectPrimitive.Portal {...portalProps}>
      <KeepLabels>
        <SelectPrimitive.Positioner
          align={align}
          alignItemWithTrigger={alignItemWithTrigger}
          alignOffset={alignOffset}
          anchor={anchor}
          className="z-70 select-none"
          collisionPadding={collisionPadding}
          data-slot="select-positioner"
          side={side}
          sideOffset={sideOffset}
        >
          <SelectPrimitive.Popup
            className="origin-(--transform-origin) rounded-lg text-foreground outline-none transition-[scale,opacity] duration-100 data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0"
            data-slot="select-popup"
            {...props}
          >
            <SelectPrimitive.ScrollUpArrow
              className="top-0 z-50 flex h-6 w-full cursor-default items-center justify-center before:pointer-events-none before:absolute before:inset-x-px before:top-px before:h-[200%] before:rounded-t-[calc(var(--radius-lg)-1px)] before:bg-linear-to-b before:from-50% before:from-popup"
              data-slot="select-scroll-up-arrow"
            >
              <HugeiconsIcon icon={ChevronUpIcon} className="relative size-4" />
            </SelectPrimitive.ScrollUpArrow>
            <div
              className={cn(
                "popup-surface relative h-full",
                fit === "field" ? "popup-width-field" : "popup-width",
              )}
            >
              <SelectPrimitive.List
                className={cn(
                  "scroll-fade-y max-h-[min(var(--available-height),22rem,90dvh)] overflow-y-auto p-1",
                  className,
                )}
                data-slot="select-list"
              >
                {children}
              </SelectPrimitive.List>
            </div>
            <SelectPrimitive.ScrollDownArrow
              className="bottom-0 z-50 flex h-6 w-full cursor-default items-center justify-center before:pointer-events-none before:absolute before:inset-x-px before:bottom-px before:h-[200%] before:rounded-b-[calc(var(--radius-lg)-1px)] before:bg-linear-to-t before:from-50% before:from-popup"
              data-slot="select-scroll-down-arrow"
            >
              <HugeiconsIcon icon={ChevronDownIcon} className="relative size-4" />
            </SelectPrimitive.ScrollDownArrow>
          </SelectPrimitive.Popup>
        </SelectPrimitive.Positioner>
      </KeepLabels>
    </SelectPrimitive.Portal>
  );
}

export function SelectItem({
  className,
  children,
  meta,
  ...props
}: SelectPrimitive.Item.Props & { meta?: React.ReactNode }): React.ReactElement {
  return (
    <SelectPrimitive.Item
      className={cn(POPUP_ROW_CLASS, POPUP_CHECK_ROW_CLASS, "ps-1.75", className)}
      data-slot="select-item"
      {...props}
    >
      <SelectPrimitive.ItemText className="flex min-w-0 items-center gap-2.5 [&_svg:not([class*='text-'])]:text-muted-foreground">
        {withMarqueeText(children)}
      </SelectPrimitive.ItemText>
      {meta === undefined ? (
        <SelectPrimitive.ItemIndicator className={POPUP_INDICATOR_CLASS}>
          <CheckedDot />
        </SelectPrimitive.ItemIndicator>
      ) : (
        <>
          <span className={POPUP_ROW_META_CLASS}>{meta}</span>
          <SelectPrimitive.ItemIndicator
            className="invisible ps-3 in-data-selected:visible"
            keepMounted
          >
            <CheckedDot />
          </SelectPrimitive.ItemIndicator>
        </>
      )}
    </SelectPrimitive.Item>
  );
}

export { SelectPrimitive };
