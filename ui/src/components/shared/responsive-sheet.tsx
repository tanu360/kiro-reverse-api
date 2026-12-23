import {
  type ComponentProps,
  type JSX,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useRef,
} from "react";
import {
  Sheet,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetPanel,
  SheetPopup,
  SheetTitle,
} from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-media-query";
import { cn } from "@/lib/utils";

interface ResponsiveSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
  className?: string;
  // Default focus is the sheet: a field opens the phone keyboard, a button shows its tooltip.
  initialFocus?: RefObject<HTMLElement | null>;
  showCloseButton?: boolean;
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
}

export function ResponsiveSheet({
  open,
  onOpenChange,
  children,
  className,
  initialFocus,
  showCloseButton = true,
  onKeyDown,
}: ResponsiveSheetProps): JSX.Element {
  const isMobile = useIsMobile();
  const popupRef = useRef<HTMLDivElement | null>(null);

  return (
    <Sheet onOpenChange={onOpenChange} open={open}>
      <SheetPopup
        className={cn(
          "outline-none",
          isMobile ? "h-full rounded-t-2xl" : "max-w-none sm:max-w-xl",
          className,
        )}
        data-responsive-side={isMobile ? "bottom" : "right"}
        initialFocus={initialFocus ?? popupRef}
        onKeyDown={onKeyDown}
        ref={popupRef}
        showCloseButton={showCloseButton}
        side={isMobile ? "bottom" : "right"}
      >
        {children}
      </SheetPopup>
    </Sheet>
  );
}

export {
  SheetDescription as ResponsiveSheetDescription,
  SheetHeader as ResponsiveSheetHeader,
  SheetPanel as ResponsiveSheetPanel,
  SheetTitle as ResponsiveSheetTitle,
};

export function ResponsiveSheetFooter({
  variant = "split",
  ...props
}: ComponentProps<typeof SheetFooter>): JSX.Element {
  return <SheetFooter variant={variant} {...props} />;
}
