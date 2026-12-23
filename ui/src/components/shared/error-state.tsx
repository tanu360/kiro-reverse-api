import { AlertCircleIcon, Refresh01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { JSX } from "react";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { errorMessage } from "@/lib/api/server-errors";
import { useT } from "@/lib/i18n";
import { EMPTY_SIZING } from "./empty-state";

export function ErrorState({
  title,
  error,
  onRetry,
  retrying = false,
  compact = false,
  notLoaded = false,
}: {
  title?: string;
  error?: unknown;
  onRetry?: () => void;
  retrying?: boolean;
  compact?: boolean;
  notLoaded?: boolean;
}): JSX.Element {
  const { t } = useT();

  if (notLoaded) {
    return (
      <div
        className="flex min-w-0 items-center justify-center px-4 py-6 text-center text-muted-foreground text-sm"
        data-slot="error-state"
        data-state="not-loaded"
        role="status"
      >
        {title ?? t("state.notLoaded")}
      </div>
    );
  }

  const message = error === undefined ? null : errorMessage(error, t);
  const sizing = EMPTY_SIZING[compact ? "compact" : "default"];
  return (
    <Empty className={sizing.root} data-slot="error-state" role="alert">
      <EmptyHeader>
        <EmptyMedia className={sizing.media} tone="destructive" variant="icon">
          <HugeiconsIcon icon={AlertCircleIcon} aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{title ?? t("state.errorTitle")}</EmptyTitle>
        {message ? (
          <EmptyDescription className="wrap-break-word">{message}</EmptyDescription>
        ) : null}
      </EmptyHeader>
      {onRetry ? (
        <EmptyContent>
          <Button
            loading={retrying}
            onClick={() => {
              if (!retrying) onRetry();
            }}
            size={compact ? "sm" : "default"}
            variant="secondary"
          >
            <HugeiconsIcon icon={Refresh01Icon} aria-hidden="true" />
            {t("actions.retry")}
          </Button>
        </EmptyContent>
      ) : null}
    </Empty>
  );
}
