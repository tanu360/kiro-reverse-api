"use client";

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { XIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type React from "react";
import { Button } from "@/components/ui/button";
import { KeepLabels } from "@/components/ui/compact-actions";
import { wrapTabFocus } from "@/components/ui/modal-focus";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useOpenAfterMount } from "@/hooks/use-open-after-mount";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

function DialogRoot({ open, ...props }: DialogPrimitive.Root.Props): React.ReactElement {
  return <DialogPrimitive.Root open={useOpenAfterMount(open)} {...props} />;
}

export const Dialog = DialogRoot as typeof DialogPrimitive.Root;

const DialogPortal: typeof DialogPrimitive.Portal = DialogPrimitive.Portal;

export function DialogClose(props: DialogPrimitive.Close.Props): React.ReactElement {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogBackdrop({
  className,
  ...props
}: DialogPrimitive.Backdrop.Props): React.ReactElement {
  return (
    <DialogPrimitive.Backdrop
      className={cn("dialog-backdrop transition-opacity duration-200", className)}
      data-slot="dialog-backdrop"
      {...props}
    />
  );
}

export type DialogSize = "sm" | "md" | "lg" | "xl" | "2xl" | "3xl";

const DIALOG_SIZE_CLASS: Record<DialogSize, string> = {
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-lg",
  xl: "max-w-xl",
  "2xl": "max-w-2xl",
  "3xl": "max-w-3xl",
};

export type DialogAnchor = "center" | "top";

function DialogViewport({
  className,
  anchor = "center",
  ...props
}: DialogPrimitive.Viewport.Props & { anchor?: DialogAnchor }): React.ReactElement {
  return (
    <DialogPrimitive.Viewport
      className={cn(
        "fixed inset-0 z-50 grid grid-rows-[1fr_auto_1fr] justify-items-center p-4 max-sm:px-(--modal-gap-x) max-sm:py-(--modal-gap-y)",
        anchor === "top" &&
          "max-sm:grid-rows-[0_1fr_0] sm:grid-rows-[minmax(--spacing(12),6dvh)_auto_1fr]",
        className,
      )}
      data-anchor={anchor}
      data-slot="dialog-viewport"
      {...props}
    />
  );
}

export const DIALOG_POPUP_CLASS =
  "dialog-glass relative row-start-2 flex max-h-full min-h-0 w-full min-w-0 translate-y-[calc(-1.25rem*var(--nested-dialogs))] scale-[calc(1-0.1*var(--nested-dialogs))] flex-col rounded-2xl border text-popover-foreground opacity-[calc(1-0.1*var(--nested-dialogs))] outline-none transition-[scale,opacity,translate] duration-200 ease-in-out will-change-transform data-nested:data-ending-style:translate-y-8 data-nested:data-starting-style:translate-y-8 data-nested-dialog-open:origin-top data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0";

export const OVERLAY_CLOSE_CLASS =
  "absolute inset-e-2 top-3 z-1 sm:inset-e-1.5 sm:top-2.5 sm:pointer-coarse:inset-e-1 sm:pointer-coarse:top-2";

export function DialogPopup({
  className,
  children,
  showCloseButton = true,
  size = "lg",
  anchor = "center",
  closeProps,
  portalProps,
  onKeyDown,
  ...props
}: DialogPrimitive.Popup.Props & {
  showCloseButton?: boolean;
  size?: DialogSize;
  anchor?: DialogAnchor;
  closeProps?: DialogPrimitive.Close.Props;
  portalProps?: DialogPrimitive.Portal.Props;
}): React.ReactElement {
  const { t } = useT();
  return (
    <DialogPortal {...portalProps}>
      <KeepLabels>
        {/* forceRender: a nested dialog draws its own backdrop so the parent dims. */}
        <DialogBackdrop forceRender />
        <DialogViewport anchor={anchor}>
          <DialogPrimitive.Popup
            className={cn(
              DIALOG_POPUP_CLASS,
              DIALOG_SIZE_CLASS[size],
              anchor === "top" && "max-sm:*:data-[slot=dialog-footer]:mt-auto",
              className,
            )}
            data-size={size}
            data-slot="dialog-popup"
            onKeyDown={(event) => {
              onKeyDown?.(event);
              wrapTabFocus(event);
            }}
            {...props}
          >
            {children}
            {showCloseButton && (
              <DialogPrimitive.Close
                aria-label={t("actions.close")}
                className={OVERLAY_CLOSE_CLASS}
                data-slot="dialog-dismiss"
                render={<Button size="icon" variant="ghost" />}
                {...closeProps}
              >
                <HugeiconsIcon icon={XIcon} />
              </DialogPrimitive.Close>
            )}
          </DialogPrimitive.Popup>
        </DialogViewport>
      </KeepLabels>
    </DialogPortal>
  );
}

export function DialogHeader({
  className,
  render,
  ...props
}: useRender.ComponentProps<"div">): React.ReactElement {
  const defaultProps = {
    className: cn(
      "flex flex-col gap-2 p-4 in-[[data-slot=dialog-popup]:has([data-slot=dialog-panel])]:pb-3 sm:in-[[data-slot=dialog-popup]:has(>[data-slot=dialog-dismiss])]:pe-12",
      className,
    ),
    "data-slot": "dialog-header",
  };

  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(defaultProps, props),
    render,
  });
}

export function DialogFooter({
  className,
  variant = "default",
  render,
  ...props
}: useRender.ComponentProps<"div"> & {
  variant?: "default" | "bare";
}): React.ReactElement {
  const defaultProps = {
    className: cn(
      "grid grid-cols-2 gap-2 rounded-b-[calc(var(--radius-2xl)-1px)] px-4 max-sm:[&>:last-child:nth-child(odd)]:col-span-2 sm:flex sm:flex-row sm:justify-end",
      variant === "default" && "border-t border-border-subtle bg-surface-inset py-4",
      variant === "bare" &&
        "in-[[data-slot=dialog-popup]:has([data-slot=dialog-panel])]:pt-3 pt-4 pb-4",
      className,
    ),
    "data-slot": "dialog-footer",
  };

  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(defaultProps, props),
    render,
  });
}

export function DialogTitle({
  className,
  ...props
}: DialogPrimitive.Title.Props): React.ReactElement {
  return (
    <DialogPrimitive.Title
      className={cn(
        "wrap-anywhere font-semibold text-subtitle max-sm:in-[[data-slot=dialog-popup]:has(>[data-slot=dialog-dismiss])]:pe-8",
        className,
      )}
      data-slot="dialog-title"
      {...props}
    />
  );
}

export function DialogDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props): React.ReactElement {
  return (
    <DialogPrimitive.Description
      className={cn("text-pretty text-muted-foreground text-sm leading-relaxed", className)}
      data-slot="dialog-description"
      {...props}
    />
  );
}

export function DialogPanel({
  className,
  scrollFade = true,
  render,
  ...props
}: useRender.ComponentProps<"div"> & {
  scrollFade?: boolean;
}): React.ReactElement {
  const defaultProps = {
    className: cn(
      "p-4 in-[[data-slot=dialog-popup]:has([data-slot=dialog-header])]:pt-1 in-[[data-slot=dialog-popup]:has([data-slot=dialog-footer]:not(.border-t))]:pb-1",
      className,
    ),
    "data-slot": "dialog-panel",
  };

  return (
    <ScrollArea overscrollContain scrollFade={scrollFade}>
      {useRender({
        defaultTagName: "div",
        props: mergeProps<"div">(defaultProps, props),
        render,
      })}
    </ScrollArea>
  );
}
