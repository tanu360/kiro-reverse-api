import { AlertCircleIcon, Refresh01Icon, XIcon } from "@hugeicons/core-free-icons";
import { type JSX, useEffect, useRef } from "react";
import { errorMessage } from "@/lib/api/server-errors";
import { useT } from "@/lib/i18n";
import { NoticeIconButton, NoticeLine } from "./notice-line";

export function ActionError({
  error,
  message,
  onRetry,
  onDismiss,
  className,
}: {
  error: unknown;
  message?: string;
  onRetry?: () => void;
  onDismiss?: () => void;
  className?: string;
}): JSX.Element {
  const { t } = useT();
  const ref = useRef<HTMLDivElement>(null);

  const shown = useRef<{ error: unknown; message?: string }>(null);

  useEffect(() => {
    const last = shown.current;
    if (last && last.error === error && last.message === message) return;
    shown.current = { error, message };
    ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [error, message]);

  return (
    <NoticeLine
      actions={
        onRetry || onDismiss ? (
          <>
            {onRetry ? (
              <NoticeIconButton icon={Refresh01Icon} label={t("actions.retry")} onClick={onRetry} />
            ) : null}
            {onDismiss ? (
              <NoticeIconButton icon={XIcon} label={t("actions.close")} onClick={onDismiss} />
            ) : null}
          </>
        ) : null
      }
      className={className}
      data-slot="action-error"
      icon={AlertCircleIcon}
      ref={ref}
      variant="error"
    >
      {message ?? (typeof error === "string" ? error : errorMessage(error, t))}
    </NoticeLine>
  );
}
