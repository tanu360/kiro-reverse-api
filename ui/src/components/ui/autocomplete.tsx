"use client";

import { Autocomplete as AutocompletePrimitive } from "@base-ui/react/autocomplete";
import type * as React from "react";
import { cn } from "@/lib/utils";

/*
 * A search field with its results in a popup under it (the settings search). The popup is the
 * one popup sheet (index.css popup-surface) that menus and selects use; rows follow the command
 * palette's: an icon tile, a title and a muted line under it, the highlight on the accent fill.
 */

export const Autocomplete: typeof AutocompletePrimitive.Root = AutocompletePrimitive.Root;
export const AutocompleteInput: typeof AutocompletePrimitive.Input = AutocompletePrimitive.Input;
/** The field's box: a press on its icon or clear button is inside the search, not outside it. */
export const AutocompleteInputGroup: typeof AutocompletePrimitive.InputGroup =
  AutocompletePrimitive.InputGroup;
export const AutocompleteCollection: typeof AutocompletePrimitive.Collection =
  AutocompletePrimitive.Collection;

/**
 * The popup under `anchor`. `width`: "anchor" takes the anchor's width (a field across a phone
 * row), "wide" is 25rem whatever the anchor (a narrow field in a toolbar), both capped by the
 * viewport. At most 28rem tall; the list scrolls inside it and the footer stays put.
 */
export function AutocompletePopup({
  className,
  anchor,
  align = "start",
  sideOffset = 8,
  width = "anchor",
  ...props
}: AutocompletePrimitive.Popup.Props & {
  anchor?: AutocompletePrimitive.Positioner.Props["anchor"];
  align?: AutocompletePrimitive.Positioner.Props["align"];
  sideOffset?: AutocompletePrimitive.Positioner.Props["sideOffset"];
  width?: "anchor" | "wide";
}): React.ReactElement {
  return (
    <AutocompletePrimitive.Portal>
      <AutocompletePrimitive.Positioner
        align={align}
        anchor={anchor}
        // z-70: above dialogs and sheets (z-50), as every anchored popup. 16 px: the phone gutter.
        className="z-70"
        collisionPadding={16}
        data-slot="autocomplete-positioner"
        sideOffset={sideOffset}
      >
        <AutocompletePrimitive.Popup
          className={cn(
            "popup-surface flex max-h-[min(var(--available-height),28rem)] max-w-(--available-width) origin-(--transform-origin) flex-col overflow-hidden text-foreground outline-none transition-[scale,opacity] duration-100 data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0",
            width === "anchor" ? "w-(--anchor-width)" : "w-100",
            className,
          )}
          data-slot="autocomplete-popup"
          {...props}
        />
      </AutocompletePrimitive.Positioner>
    </AutocompletePrimitive.Portal>
  );
}

export function AutocompleteList({
  className,
  ...props
}: AutocompletePrimitive.List.Props): React.ReactElement {
  return (
    <AutocompletePrimitive.List
      className={cn(
        "scroll-fade-y min-h-0 flex-1 scroll-py-1 overflow-y-auto overscroll-contain p-1 outline-none data-empty:p-0",
        className,
      )}
      data-slot="autocomplete-list"
      {...props}
    />
  );
}

export function AutocompleteEmpty({
  className,
  ...props
}: AutocompletePrimitive.Empty.Props): React.ReactElement {
  return (
    <AutocompletePrimitive.Empty
      className={cn(
        "wrap-anywhere text-center text-meta text-muted-foreground not-empty:px-3 not-empty:py-6",
        className,
      )}
      data-slot="autocomplete-empty"
      {...props}
    />
  );
}

/** Read out to screen readers as the results change (a count), not shown. */
export function AutocompleteStatus({
  className,
  ...props
}: AutocompletePrimitive.Status.Props): React.ReactElement {
  return (
    <AutocompletePrimitive.Status
      className={cn("sr-only", className)}
      data-slot="autocomplete-status"
      {...props}
    />
  );
}

export function AutocompleteGroup({
  className,
  ...props
}: AutocompletePrimitive.Group.Props): React.ReactElement {
  return (
    <AutocompletePrimitive.Group
      className={cn("[[role=group]+&]:mt-1", className)}
      data-slot="autocomplete-group"
      {...props}
    />
  );
}

export function AutocompleteGroupLabel({
  className,
  ...props
}: AutocompletePrimitive.GroupLabel.Props): React.ReactElement {
  return (
    <AutocompletePrimitive.GroupLabel
      className={cn("px-2 pt-2 pb-1 font-medium text-muted-foreground text-xs", className)}
      data-slot="autocomplete-group-label"
      {...props}
    />
  );
}

/** A 44 px row (48 px for a finger): an icon tile, then a title over a muted line. */
export function AutocompleteItem({
  className,
  ...props
}: AutocompletePrimitive.Item.Props): React.ReactElement {
  return (
    <AutocompletePrimitive.Item
      className={cn(
        "group/autocomplete-item flex min-h-11 cursor-pointer select-none items-center gap-3 rounded-md px-2 py-1 text-foreground text-sm outline-none data-disabled:pointer-events-none data-highlighted:bg-accent data-disabled:opacity-64 pointer-coarse:min-h-12",
        className,
      )}
      data-slot="autocomplete-item"
      {...props}
    />
  );
}

/** The row's 28 px icon tile; the icon brightens with the row's highlight. */
export function AutocompleteItemIcon({
  className,
  ...props
}: React.ComponentProps<"span">): React.ReactElement {
  return (
    <span
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-md border text-muted-foreground group-data-highlighted/autocomplete-item:text-foreground [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      data-slot="autocomplete-item-icon"
      {...props}
    />
  );
}

/** The title over a muted line, each cut to one line. */
export function AutocompleteItemText({
  title,
  description,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
}): React.ReactElement {
  return (
    <span className="flex min-w-0 flex-1 flex-col" data-slot="autocomplete-item-text">
      <span className="truncate font-medium">{title}</span>
      {description ? (
        <span className="truncate text-meta text-muted-foreground">{description}</span>
      ) : null}
    </span>
  );
}

/**
 * Key hints along the popup's bottom edge, then the result count. A touch screen has no keys, so
 * it keeps only the last item, the count.
 */
export function AutocompleteFooter({
  className,
  ...props
}: React.ComponentProps<"div">): React.ReactElement {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center gap-4 border-t px-3 py-2 text-meta text-muted-foreground pointer-coarse:*:not-last:hidden",
        className,
      )}
      data-slot="autocomplete-footer"
      {...props}
    />
  );
}

/** `text` with the matched spans (`ranges`, [start, end) and sorted) marked. */
export function AutocompleteMatch({
  text,
  ranges,
}: {
  text: string;
  ranges: readonly (readonly [number, number])[];
}): React.ReactElement {
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const [start, end] of ranges) {
    if (start > at) parts.push(text.slice(at, start));
    parts.push(
      <mark className="rounded-xs bg-foreground/10 text-inherit dark:bg-foreground/15" key={start}>
        {text.slice(start, end)}
      </mark>,
    );
    at = end;
  }
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}
