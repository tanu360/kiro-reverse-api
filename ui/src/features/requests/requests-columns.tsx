import { CircleXIcon } from "@hugeicons/core-free-icons";
import { type JSX, useMemo } from "react";
import type { DataTableColumn } from "@/components/shared/data-table";
import { DisplayEmail } from "@/components/shared/display-email";
import { ListCard } from "@/components/shared/list-card";
import { ModelLogo } from "@/components/shared/model-logo";
import { StatusDot } from "@/components/shared/status-dot";
import { TruncatedText } from "@/components/shared/truncated-text";
import { Badge } from "@/components/ui/badge";
import type { RequestRecord } from "@/lib/api/types";
import { EMPTY, formatDateTime, formatItems } from "@/lib/format";
import { type TFunction, useT } from "@/lib/i18n";
import { useDisplayEmail } from "@/lib/privacy";
import { cn } from "@/lib/utils";
import { ErrorTypeLabel } from "./error-type-badge";
import {
  CacheHit,
  CreditsChip,
  DurationChip,
  ErrorMessage,
  ErrorPill,
  Muted,
  outputSpeed,
  Rail,
  RequestIdCopy,
  SpeedChip,
  StatusNode,
  TokenFigures,
  TokenTotalBar,
  TokenUsage,
  usedNoTokens,
  WhenInline,
  WhenStack,
} from "./request-cells";
import { CallerLabel, requestCaller } from "./request-client";
import { isKnownEndpoint, isRefused, normalizeApiKeyMask } from "./request-model";

const NAME_CAP = "max-w-28 @5xl/requests:max-w-32 @7xl/requests:max-w-40";
// No 112px step: at 1024px with the sidebar it cut all claude-sonnet-* to the same text.
const MODEL_CAP = "max-w-32 @5xl/requests:max-w-40 @7xl/requests:max-w-48";
const MODEL_CAP_WIDE = "max-w-40 @5xl/requests:max-w-56 @7xl/requests:max-w-72";
const TOKENS_WIDTH = "w-40 @5xl/requests:w-44 @7xl/requests:w-52";

export interface RequestViewOptions {
  accounts?: boolean;
  messages?: boolean;
  details?: boolean;
}

export function StatusBadge({ record, size }: { record: RequestRecord; size?: "sm" }): JSX.Element {
  const { t } = useT("requests");
  if (isRefused(record)) {
    return (
      <Badge size={size} tone="warning">
        {t("errorType.refusal")}
      </Badge>
    );
  }
  if (record.success) {
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center gap-2 font-medium text-muted-foreground text-xs",
          size === "sm" ? "h-5" : "h-6",
        )}
      >
        <StatusDot tone="success" />
        {t("ok")}
      </span>
    );
  }
  return (
    <Badge icon={CircleXIcon} size={size} tone="destructive">
      {t("fail")}
      {record.status ? ` ${String(record.status)}` : ""}
    </Badge>
  );
}

function ApiKeyCode({
  value,
  className = "text-sm text-muted-foreground",
}: {
  value?: string;
  className?: string;
}): JSX.Element {
  const masked = normalizeApiKeyMask(value);
  if (!masked) return <Muted />;
  return <TruncatedText className={cn("font-mono", className)}>{masked}</TruncatedText>;
}

export function endpointLabel(endpoint: string | undefined, t: TFunction): string {
  return isKnownEndpoint(endpoint) ? t(`client.${endpoint}`) : EMPTY;
}

function AccountCell({ record }: { record: RequestRecord }): JSX.Element {
  const key = normalizeApiKeyMask(record.apiKeyMasked);
  return (
    <span className="flex min-w-0 flex-col items-start gap-1">
      <DisplayEmail className={NAME_CAP} email={record.email} id={record.accountId} />
      {key ? (
        <ApiKeyCode
          className={cn(NAME_CAP, "text-meta text-muted-foreground @[68rem]/requests:hidden")}
          value={key}
        />
      ) : null}
    </span>
  );
}

function TimeCell({
  record,
  errorShown,
}: {
  record: RequestRecord;
  errorShown: string;
}): JSX.Element {
  return (
    <>
      <Rail variant="table" />
      <span className="flex items-center gap-3">
        <StatusNode record={record} />
        <WhenStack record={record}>
          {record.errorType ? (
            <ErrorTypeLabel
              className={cn("max-w-24 text-meta text-muted-foreground", errorShown)}
              type={record.errorType}
            />
          ) : null}
        </WhenStack>
      </span>
    </>
  );
}

function ModelCell({ record, cap }: { record: RequestRecord; cap: string }): JSX.Element {
  return (
    <span className="flex min-w-0 flex-col gap-1">
      {record.model ? (
        <span className="flex min-w-0 items-center gap-2">
          <ModelLogo model={record.model} />
          <TruncatedText className={cn("font-medium", cap)}>{record.model}</TruncatedText>
        </span>
      ) : (
        <Muted />
      )}
      <CallerLabel
        className={cn("text-meta text-muted-foreground", record.model && "ps-6")}
        record={record}
      />
    </span>
  );
}

function CreditsCell({ record }: { record: RequestRecord }): JSX.Element {
  return (
    <span className="flex flex-col items-start gap-1">
      <CreditsChip record={record} />
      <span className="@4xl/requests:hidden">
        <DurationChip record={record} />
      </span>
    </span>
  );
}

function DurationCell({
  record,
  details,
}: {
  record: RequestRecord;
  details: boolean;
}): JSX.Element {
  if (!details || outputSpeed(record) === undefined) return <DurationChip record={record} />;
  return (
    <span className="flex flex-col items-start gap-1">
      <DurationChip record={record} />
      <span className="@6xl/requests:hidden">
        <SpeedChip record={record} />
      </span>
    </span>
  );
}

function ErrorCell({
  record,
  showMessage,
  showStatus,
}: {
  record: RequestRecord;
  showMessage: boolean;
  showStatus: boolean;
}): JSX.Element {
  if (record.success && !isRefused(record)) return <Muted />;
  return (
    <span className="flex min-w-0 max-w-40 flex-col items-start gap-1 @7xl/requests:max-w-64">
      <ErrorPill record={record} status={showStatus} />
      {showMessage ? <ErrorMessage className="hidden @5xl/requests:block" record={record} /> : null}
    </span>
  );
}

export function useRequestSummary(accounts = true): (record: RequestRecord) => string {
  const { t, lang } = useT("requests");
  const displayEmail = useDisplayEmail();
  return (record) =>
    formatItems(
      [
        record.model,
        isRefused(record)
          ? t("errorType.refusal")
          : record.success
            ? t("ok")
            : `${t("fail")}${record.status ? ` ${String(record.status)}` : ""}`,
        accounts ? displayEmail(record.email, record.accountId) : "",
      ].filter(Boolean),
      lang,
    );
}

export function RequestCard({
  record,
  onOpen,
  accounts = true,
  messages = true,
  details = false,
}: {
  record: RequestRecord;
  onOpen?: () => void;
} & RequestViewOptions): JSX.Element {
  const { t, lang } = useT("requests");
  const summary = useRequestSummary(accounts);
  const tokens = !usedNoTokens(record);
  const speed = outputSpeed(record) !== undefined;
  const cache = record.inTokens > 0;
  return (
    <ListCard
      action={
        details && record.requestId ? (
          <span className="me-0.5 sm:me-1 sm:pointer-coarse:me-1.5">
            <RequestIdCopy record={record} />
          </span>
        ) : undefined
      }
      leading={<StatusNode record={record} />}
      onOpen={onOpen}
      openDescription={onOpen ? summary(record) : undefined}
      openLabel={onOpen ? t("detail.open", { time: formatDateTime(record.ts, lang) }) : undefined}
      title={<WhenInline record={record} />}
      variant="row"
    >
      <Rail variant="card" />
      <div className="flex min-w-0 flex-col gap-2 ps-7">
        <div className="flex min-w-0 items-center gap-1.5 text-meta text-muted-foreground">
          {record.model ? (
            <>
              <ModelLogo className="size-3.5" model={record.model} />
              <span className="min-w-0 truncate font-medium text-foreground">{record.model}</span>
            </>
          ) : (
            <Muted />
          )}
          {requestCaller(record) ? (
            <>
              <span aria-hidden="true">·</span>
              <CallerLabel className="shrink-0" record={record} />
            </>
          ) : null}
        </div>
        <div className="flex min-w-0 items-center gap-2 text-sm">
          {tokens ? <TokenTotalBar className="flex-1" record={record} /> : null}
          <div className={cn("flex shrink-0 items-center gap-3", !tokens && "flex-1")}>
            {record.success || record.credits > 0 ? <CreditsChip record={record} /> : null}
            <DurationChip record={record} />
          </div>
        </div>
        {tokens ? <TokenFigures record={record} /> : null}
        {details && (speed || cache) ? (
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-sm">
            {speed ? <SpeedChip record={record} /> : null}
            {cache ? <CacheHit labelled record={record} /> : null}
          </div>
        ) : null}
        {accounts ? (
          <DisplayEmail
            className="text-meta text-muted-foreground"
            email={record.email}
            id={record.accountId}
          />
        ) : null}
        {record.success && !isRefused(record) ? null : (
          <div className="flex min-w-0 flex-col items-start gap-1">
            <ErrorPill record={record} status />
            {messages ? (
              <ErrorMessage
                className="line-clamp-2 whitespace-normal wrap-anywhere"
                record={record}
              />
            ) : null}
          </div>
        )}
      </div>
    </ListCard>
  );
}

const COMPACT_PADDING = "px-2 @7xl/requests:px-2.5";
const CREDITS_END = "pe-4 @4xl/requests:pe-2 @7xl/requests:pe-2.5";
const FROM_4XL = "hidden @4xl/requests:table-cell";
const FROM_6XL = "hidden @6xl/requests:table-cell";
const BODY_CELL = "py-3";
const ACCOUNT_COLUMNS = new Set(["account", "api_key"]);
const DETAIL_COLUMNS = new Set(["cache_hit", "speed", "request_id"]);

function withCompactPadding(
  columns: DataTableColumn<RequestRecord>[],
): DataTableColumn<RequestRecord>[] {
  const last = columns.length - 1;
  return columns.map((column, index) => ({
    ...column,
    className: cn(
      index === 0 ? "py-3" : BODY_CELL,
      index !== 0 && index !== last && COMPACT_PADDING,
      column.className,
    ),
    headerClassName: cn(index !== 0 && index !== last && COMPACT_PADDING, column.headerClassName),
  }));
}

export function useRequestColumns({
  accounts = true,
  messages = true,
  details = false,
}: RequestViewOptions = {}): DataTableColumn<RequestRecord>[] {
  const { t } = useT("requests");
  return useMemo<DataTableColumn<RequestRecord>[]>(() => {
    const errorFrom = details ? FROM_6XL : FROM_4XL;
    const columns: DataTableColumn<RequestRecord>[] = [
      {
        id: "time",
        header: t("time"),
        sortable: true,
        sticky: true,
        width: "7.5rem",
        cell: (row) => (
          <TimeCell
            errorShown={details ? "@6xl/requests:hidden" : "@4xl/requests:hidden"}
            record={row}
          />
        ),
      },
      {
        id: "model",
        header: t("model"),
        sortable: true,
        cell: (row) => (
          <ModelCell cap={accounts || details ? MODEL_CAP : MODEL_CAP_WIDE} record={row} />
        ),
      },
      {
        id: "account",
        header: t("account"),
        sortable: true,
        cell: (row) => <AccountCell record={row} />,
      },
      {
        id: "api_key",
        header: t("apiKey"),
        sortable: true,
        width: "8.5rem",
        className: "hidden @[68rem]/requests:table-cell",
        headerClassName: "hidden @[68rem]/requests:table-cell",
        cell: (row) => <ApiKeyCode value={row.apiKeyMasked} />,
      },
      {
        id: "tokens",
        header: t("tokens"),
        sortable: true,
        cell: (row) => <TokenUsage className={TOKENS_WIDTH} record={row} />,
      },
      {
        id: "cache_hit",
        header: t("cacheHit"),
        cell: (row) => <CacheHit record={row} />,
      },
      {
        id: "credits",
        header: t("credits"),
        sortable: true,
        className: CREDITS_END,
        headerClassName: CREDITS_END,
        cell: (row) => <CreditsCell record={row} />,
      },
      {
        id: "duration",
        header: t("duration"),
        sortable: true,
        className: FROM_4XL,
        headerClassName: FROM_4XL,
        cell: (row) => <DurationCell details={details} record={row} />,
      },
      {
        id: "speed",
        header: t("speed"),
        className: FROM_6XL,
        headerClassName: FROM_6XL,
        cell: (row) => <SpeedChip record={row} />,
      },
      {
        id: "request_id",
        header: t("requestId"),
        cell: (row) => <RequestIdCopy record={row} />,
      },
      {
        id: "error",
        header: t("error"),
        className: errorFrom,
        headerClassName: errorFrom,
        cell: (row) => <ErrorCell record={row} showMessage={messages} showStatus />,
      },
    ];
    return withCompactPadding(
      columns.filter((column) => details || !DETAIL_COLUMNS.has(column.id)),
    ).filter((column) => accounts || !ACCOUNT_COLUMNS.has(column.id));
  }, [t, accounts, messages, details]);
}
