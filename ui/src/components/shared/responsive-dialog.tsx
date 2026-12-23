import type { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { JSX, ReactNode, RefObject } from "react";
import { Button, ICON_BUTTON_PULL } from "@/components/ui/button";
import {
  Dialog,
  type DialogAnchor,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  type DialogSize,
  DialogTitle,
} from "@/components/ui/dialog";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

interface ResponsiveDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  panel?: boolean;
  size?: DialogSize;
  anchor?: DialogAnchor;
  onBack?: () => void;
  backLabel?: string;
  dismissible?: boolean;
  initialFocus?: RefObject<HTMLElement | null>;
  finalFocus?: DialogPrimitive.Popup.Props["finalFocus"];
}

function TitleRow({
  title,
  onBack,
  backLabel,
  Title,
}: {
  title: ReactNode;
  onBack?: () => void;
  backLabel: string;
  Title: typeof DialogTitle;
}): JSX.Element {
  if (!onBack) return <Title>{title}</Title>;
  return (
    <div className="flex min-w-0 items-start gap-1.5" data-slot="responsive-dialog-title-row">
      <span className="flex h-lh shrink-0 items-center text-subtitle">
        <Button
          aria-label={backLabel}
          className={cn("shrink-0", ICON_BUTTON_PULL.icon.start)}
          onClick={onBack}
          size="icon"
          variant="ghost"
        >
          <HugeiconsIcon aria-hidden="true" icon={ArrowLeft01Icon} />
        </Button>
      </span>
      <Title className="min-w-0">{title}</Title>
    </div>
  );
}

export function ResponsiveDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  panel = true,
  size = "lg",
  anchor = "center",
  onBack,
  backLabel,
  dismissible = true,
  initialFocus,
  finalFocus,
}: ResponsiveDialogProps): JSX.Element {
  const { t } = useT();
  const back = backLabel ?? t("actions.back");

  const handleOpenChange = (next: boolean, details?: { reason?: string }) => {
    if (!next && !dismissible && details?.reason === "escape-key") return;
    onOpenChange(next);
  };

  return (
    <Dialog disablePointerDismissal={!dismissible} onOpenChange={handleOpenChange} open={open}>
      <DialogPopup
        anchor={anchor}
        closeProps={{ disabled: !dismissible }}
        finalFocus={finalFocus}
        initialFocus={initialFocus}
        size={size}
      >
        <DialogHeader>
          <TitleRow backLabel={back} onBack={onBack} title={title} Title={DialogTitle} />
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        {panel ? <DialogPanel>{children}</DialogPanel> : children}
        {footer ? <DialogFooter>{footer}</DialogFooter> : null}
      </DialogPopup>
    </Dialog>
  );
}
