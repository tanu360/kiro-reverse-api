import {
  AlertCircleIcon,
  CircleCheckIcon,
  CircleSlashIcon,
  Clock01Icon,
  InformationCircleIcon,
  TriangleAlertIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { JSX } from "react";
import { PageHeader, PageHeaderLayout, RefreshButton } from "@/components/shared/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import type { UserKey } from "@/lib/api/user-panel";
import { dateTimeFormat, formatDateTime, unixToDate } from "@/lib/format";
import { type Lang, useT } from "@/lib/i18n";
import { type UserKeyStatus, userKeyStatus } from "./key-status";

export function formatDay(unixSec: number, lang: Lang): string {
  return dateTimeFormat(lang, { dateStyle: "medium" }).format(unixToDate(unixSec));
}

function KeyStatusBadges({ apiKey }: { apiKey: UserKey }): JSX.Element {
  const { t, lang } = useT("user-panel");
  const status = userKeyStatus(apiKey);
  return (
    <span className="inline-flex flex-wrap items-center gap-1" data-slot="key-status">
      {status === "off" ? (
        <Badge icon={CircleSlashIcon} tone="neutral">
          {t("status.off")}
        </Badge>
      ) : status === "expired" ? (
        <Badge icon={Clock01Icon} tone="warning">
          {t("status.expired")}
        </Badge>
      ) : status !== "active" ? (
        <Badge icon={AlertCircleIcon} tone="destructive">
          {t("status.limitReached")}
        </Badge>
      ) : (
        <Badge icon={CircleCheckIcon} tone="success">
          {t("status.active")}
        </Badge>
      )}
      {status === "active" && apiKey.expiresAt > 0 ? (
        <Badge icon={Clock01Icon} tone="neutral">
          {t("status.expires", { date: formatDay(apiKey.expiresAt, lang) })}
        </Badge>
      ) : null}
    </span>
  );
}

export function KeyHeading({
  apiKey,
  failed = false,
  fetching,
  onRefresh,
}: {
  apiKey: UserKey | undefined;
  failed?: boolean;
  fetching: boolean;
  onRefresh: () => void;
}): JSX.Element {
  const { t } = useT("user-panel");
  const refresh = <RefreshButton fetching={fetching} onRefresh={onRefresh} />;
  if (!apiKey && failed) {
    return <PageHeader actions={refresh} description={t("description")} title={t("title")} />;
  }
  if (!apiKey) {
    return (
      <PageHeaderLayout
        actions={refresh}
        busy
        description={t("description")}
        heading={
          <>
            <Skeleton className="h-7 w-28" />
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-6 w-18 rounded-full" />
          </>
        }
      />
    );
  }
  return (
    <PageHeader
      actions={refresh}
      description={t("description")}
      meta={
        <>
          <code className="font-mono text-meta text-muted-foreground" data-slot="key-masked">
            {apiKey.keyMasked}
          </code>
          <KeyStatusBadges apiKey={apiKey} />
        </>
      }
      title={apiKey.name || t("title")}
    />
  );
}

const REFUSED_ALERT = {
  off: "alert.off",
  tokenLimit: "alert.tokenLimit",
  creditLimit: "alert.creditLimit",
  callLimit: "alert.callLimit",
} as const satisfies Record<Exclude<UserKeyStatus, "active" | "expired">, string>;

export function KeyNotice({ apiKey }: { apiKey: UserKey }): JSX.Element | null {
  const { t, lang } = useT("user-panel");
  const status = userKeyStatus(apiKey);
  if (status === "active" && apiKey.keysRequired) return null;
  return (
    <>
      {status === "active" ? null : (
        <Alert data-status={status} variant="warning">
          <HugeiconsIcon icon={TriangleAlertIcon} aria-hidden="true" />
          <AlertDescription>
            {status === "expired"
              ? t("alert.expired", { date: formatDateTime(apiKey.expiresAt, lang) })
              : t(REFUSED_ALERT[status])}
          </AlertDescription>
        </Alert>
      )}
      {apiKey.keysRequired ? null : (
        <Alert data-status="not-required" role="note" variant="info">
          <HugeiconsIcon icon={InformationCircleIcon} aria-hidden="true" />
          <AlertDescription>{t("alert.notRequired")}</AlertDescription>
        </Alert>
      )}
    </>
  );
}
