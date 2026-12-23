import {
  AlertCircleIcon,
  ArrowDataTransferHorizontalIcon,
  BubbleChatIcon,
  Message01Icon,
  PlayIcon,
  UserCircleIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import {
  type JSX,
  lazy,
  memo,
  type Ref,
  Suspense,
  useCallback,
  useDeferredValue,
  useId,
  useImperativeHandle,
  useMemo,
  useState,
} from "react";
import { CopyButton } from "@/components/shared/copy-button";
import { CreditAmount } from "@/components/shared/credit-amount";
import { PagerChevronButton } from "@/components/shared/data-table-pagination";
import { DisplayEmail } from "@/components/shared/display-email";
import { InfoHint } from "@/components/shared/info-hint";
import { KeyValueGrid, type KeyValueItem } from "@/components/shared/key-value-grid";
import { ModelLogo } from "@/components/shared/model-logo";
import {
  ResponsiveSheet,
  ResponsiveSheetDescription,
  ResponsiveSheetFooter,
  ResponsiveSheetHeader,
  ResponsiveSheetPanel,
  ResponsiveSheetTitle,
} from "@/components/shared/responsive-sheet";
import { SectionCard } from "@/components/shared/section-card";
import { StatStrip, type StatStripItem } from "@/components/shared/stat-strip";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CompactOnPhone } from "@/components/ui/compact-actions";
import { scopedShortcuts } from "@/hooks/use-key-shortcut";
import { accountsQuery } from "@/lib/api/accounts";
import type { RequestRecord } from "@/lib/api/types";
import {
  dateTimeFormat,
  EMPTY,
  formatCreditsExact,
  formatDurationMs,
  formatNumber,
  formatPercent,
  unixToDate,
} from "@/lib/format";
import { fillNodes, type Lang, useT } from "@/lib/i18n";
import { useMaskText } from "@/lib/privacy";
import { nonEmpty } from "@/lib/utils";
import { ConversationSheet } from "./conversation-sheet";
import { requestProxyText } from "./proxy-failure";
import { ReplayDialog } from "./replay-dialog";
import { AttemptsCard } from "./request-attempts";
import { ErrorPill, outputSpeed, SpeedChip } from "./request-cells";
import { CallerLabel, requestCaller } from "./request-client";
import {
  endpointPath,
  isKnownErrorType,
  isRefused,
  normalizeApiKeyMask,
  requestTries,
  rowKey,
} from "./request-model";
import { effortText, stopReasonText } from "./request-outcome";
import { type RequestViewOptions, StatusBadge } from "./requests-columns";

const PREVIOUS_KEYS = ["ArrowLeft", "k"] as const;
const NEXT_KEYS = ["ArrowRight", "j"] as const;

const AccountDetailSheet = lazy(() =>
  import("@/features/accounts/account-detail-sheet").then((module) => ({
    default: module.AccountDetailSheet,
  })),
);

interface RequestDetailSheetProps extends RequestViewOptions {
  record: RequestRecord | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  position: number;
  count: number;
  onPrevious?: () => void;
  onNext?: () => void;
  onShowConversation?: (conversationId: string) => void;
  actions?: boolean;
  persistent?: boolean;
}

export function RequestDetailSheet({
  record,
  open,
  onOpenChange,
  position,
  count,
  onPrevious,
  onNext,
  onShowConversation,
  accounts = true,
  messages = true,
  details = false,
  actions = true,
  persistent = true,
}: RequestDetailSheetProps): JSX.Element {
  const { t } = useT("requests");
  // Deferred so a held arrow key does not queue a full render per key repeat.
  const deferredOpen = useDeferredValue(open);
  const deferredRecord = useDeferredValue(record);
  const deferredPosition = useDeferredValue(position);
  const stepping = open && deferredOpen;
  const shown = stepping ? deferredRecord : record;
  const shownPosition = stepping ? deferredPosition : position;
  const [accountSheet, setAccountSheet] = useState<{
    id: string;
    open: boolean;
    session: number;
  } | null>(null);
  const [conversationOpen, setConversationOpen] = useState(false);
  const [replayOpen, setReplayOpen] = useState(false);
  const accountId = accounts && actions ? (shown?.accountId ?? "") : "";
  const accountList = useQuery({ ...accountsQuery(), enabled: open && accountId !== "" });
  const accountGone =
    accountList.data !== undefined && !accountList.data.some((account) => account.id === accountId);
  const canOpenAccount = accountId !== "" && !accountGone;
  const openAccount = useCallback(() => {
    setAccountSheet((current) => ({
      id: accountId,
      open: true,
      session: (current?.session ?? 0) + 1,
    }));
  }, [accountId]);
  const history = actions && persistent;
  const openConversation = useCallback(() => {
    setConversationOpen(true);
  }, []);
  const openReplay = useCallback(() => {
    setReplayOpen(true);
  }, []);

  return (
    <ResponsiveSheet
      onOpenChange={onOpenChange}
      onKeyDown={scopedShortcuts([
        { keys: PREVIOUS_KEYS, run: onPrevious },
        { keys: NEXT_KEYS, run: onNext },
      ])}
      open={open}
    >
      <RequestDetailHeader
        actions={actions}
        canOpenAccount={canOpenAccount}
        history={history}
        onOpenAccount={openAccount}
        onOpenConversation={openConversation}
        onOpenReplay={openReplay}
        record={shown}
      />
      {shown ? (
        <RequestDetailBody
          accounts={accounts}
          details={details}
          key={rowKey(shown, shownPosition)}
          messages={messages}
          record={shown}
        />
      ) : null}
      <ResponsiveSheetFooter>
        <span className="text-meta text-muted-foreground tabular-nums">
          {position > 0 ? t("detail.position", { index: position, count }) : null}
        </span>
        <div className="flex items-center gap-2">
          <PagerChevronButton
            direction="previous"
            disabled={!onPrevious}
            keyShortcuts="ArrowLeft K"
            label={t("detail.previous")}
            onClick={() => onPrevious?.()}
          />
          <PagerChevronButton
            direction="next"
            disabled={!onNext}
            keyShortcuts="ArrowRight J"
            label={t("detail.next")}
            onClick={() => onNext?.()}
          />
        </div>
      </ResponsiveSheetFooter>
      {history && shown?.conversationId ? (
        <ConversationSheet
          conversationId={shown.conversationId}
          currentId={shown.id}
          key={shown.conversationId}
          onOpenChange={setConversationOpen}
          onShowInLog={
            onShowConversation
              ? (id) => {
                  setConversationOpen(false);
                  onShowConversation(id);
                }
              : undefined
          }
          open={conversationOpen && open}
        />
      ) : null}
      {history && shown?.hasBody ? (
        <ReplayDialog
          key={`replay-${String(shown.id)}`}
          onOpenChange={setReplayOpen}
          open={replayOpen && open}
          record={shown}
        />
      ) : null}
      {accountSheet ? (
        <Suspense fallback={null}>
          <AccountDetailSheet
            accountId={accountSheet.id}
            key={`account-${String(accountSheet.session)}`}
            onOpenChange={(next) => {
              setAccountSheet((current) => (current ? { ...current, open: next } : null));
            }}
            open={accountSheet.open && open}
          />
        </Suspense>
      ) : null}
    </ResponsiveSheet>
  );
}

export interface RequestSheetHandle {
  open: (record: RequestRecord) => void;
}

interface Selection {
  key: string;
  record: RequestRecord;
}

export function SteppedRequestSheet({
  ref,
  rows,
  getKey,
  onShowConversation,
  ...options
}: RequestViewOptions &
  Pick<RequestDetailSheetProps, "actions" | "persistent"> & {
    ref: Ref<RequestSheetHandle>;
    rows: RequestRecord[];
    getKey: (record: RequestRecord, index: number) => string;
    onShowConversation?: (conversationId: string) => void;
  }): JSX.Element {
  const [selection, setSelection] = useState<Selection | null>(null);
  const [open, setOpen] = useState(false);
  const keys = useMemo(() => rows.map((row, index) => getKey(row, index)), [rows, getKey]);
  const positions = useMemo(() => {
    const map = new Map<string, number>();
    keys.forEach((key, index) => {
      if (!map.has(key)) map.set(key, index);
    });
    return map;
  }, [keys]);
  const selectedIndex = selection ? (positions.get(selection.key) ?? -1) : -1;
  const selectedRecord = selectedIndex >= 0 ? rows[selectedIndex] : (selection?.record ?? null);

  useImperativeHandle(
    ref,
    () => ({
      open: (row) => {
        const index = rows.indexOf(row);
        if (index < 0) return;
        setSelection({ key: keys[index], record: row });
        setOpen(true);
      },
    }),
    [rows, keys],
  );

  const stepTo = (index: number) => {
    setSelection({ key: keys[index], record: rows[index] });
  };

  return (
    <RequestDetailSheet
      {...options}
      count={rows.length}
      onNext={
        selectedIndex >= 0 && selectedIndex < rows.length - 1
          ? () => {
              stepTo(selectedIndex + 1);
            }
          : undefined
      }
      onOpenChange={setOpen}
      onPrevious={
        selectedIndex > 0
          ? () => {
              stepTo(selectedIndex - 1);
            }
          : undefined
      }
      onShowConversation={
        onShowConversation
          ? (conversation) => {
              setOpen(false);
              onShowConversation(conversation);
            }
          : undefined
      }
      open={open}
      position={selectedIndex + 1}
      record={selectedRecord}
    />
  );
}

const RequestDetailHeader = memo(function RequestDetailHeader({
  record,
  actions,
  canOpenAccount,
  history,
  onOpenAccount,
  onOpenConversation,
  onOpenReplay,
}: {
  record: RequestRecord | null;
  actions: boolean;
  canOpenAccount: boolean;
  history: boolean;
  onOpenAccount: () => void;
  onOpenConversation: () => void;
  onOpenReplay: () => void;
}): JSX.Element {
  const { t, lang } = useT("requests");
  const maskText = useMaskText();
  return (
    <ResponsiveSheetHeader className={record ? "gap-4" : undefined}>
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="mt-1 flex size-10 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-surface-2"
        >
          <ModelLogo className="size-5" model={record?.model ?? ""} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <ResponsiveSheetTitle className="truncate">
            {nonEmpty(record?.model) ?? t("detail.title")}
          </ResponsiveSheetTitle>
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            {record ? <StatusBadge record={record} size="sm" /> : null}
            <ResponsiveSheetDescription className="min-w-0 truncate text-nowrap">
              {record ? exactTime(record.ts, lang) : EMPTY}
            </ResponsiveSheetDescription>
          </div>
        </div>
      </div>
      {record && actions ? (
        <CompactOnPhone>
          <div className="flex flex-wrap items-center gap-2 -me-8 max-sm:me-0 max-sm:justify-center">
            {canOpenAccount ? (
              <Button onClick={onOpenAccount} size="sm" variant="secondary">
                <HugeiconsIcon aria-hidden="true" icon={UserCircleIcon} />
                {t("detail.openAccount")}
              </Button>
            ) : null}
            {history && record.conversationId ? (
              <Button onClick={onOpenConversation} size="sm" variant="secondary">
                <HugeiconsIcon aria-hidden="true" icon={BubbleChatIcon} />
                {t("detail.openConversation")}
              </Button>
            ) : null}
            {history && record.hasBody && record.id !== undefined ? (
              <Button onClick={onOpenReplay} size="sm" variant="secondary">
                <HugeiconsIcon aria-hidden="true" icon={PlayIcon} />
                {t("detail.replay")}
              </Button>
            ) : null}
            <CopyButton
              className="ms-auto max-sm:ms-0"
              label={t("detail.copyJson")}
              showLabel
              value={() => Promise.resolve(recordJson(record, maskText))}
            />
          </div>
        </CompactOnPhone>
      ) : null}
    </ResponsiveSheetHeader>
  );
});

const RequestDetailBody = memo(function RequestDetailBody({
  record,
  accounts,
  messages,
  details,
}: {
  record: RequestRecord;
  accounts: boolean;
  messages: boolean;
  details: boolean;
}): JSX.Element {
  const { t, lang } = useT("requests");
  const maskText = useMaskText();
  const failed = !record.success;
  const refused = isRefused(record);
  const apiKey = normalizeApiKeyMask(record.apiKeyMasked);
  const message =
    maskText(record.message) || (failed ? t("noErrorMessage") : t("detail.noMessage"));
  const proxyText = requestProxyText(record, t);
  const noUsage =
    failed &&
    record.inTokens + record.outTokens === 0 &&
    !record.cacheReadTokens &&
    !record.cacheWriteTokens;

  let credits: JSX.Element | string;
  if (failed && record.credits === 0) {
    credits = <span className="font-normal text-muted-foreground">{EMPTY}</span>;
  } else if (details) {
    credits = formatCreditsExact(record.credits, lang);
  } else {
    credits = <CreditAmount digits={4} value={record.credits} />;
  }
  const stats: StatStripItem[] = [
    {
      label: t("duration"),
      value: details ? (
        <ExactDuration record={record} />
      ) : (
        formatDurationMs(record.durationMs, Boolean(record.endpoint), lang)
      ),
    },
    { label: t("credits"), value: credits },
  ];
  if (!noUsage) {
    stats.push({
      label: t("tokens"),
      value: formatNumber(record.inTokens + record.outTokens, lang),
    });
  }

  const type = record.errorType;
  const notice =
    failed || record.message ? (
      <Alert role="none" variant={failed ? "error" : refused ? "warning" : "default"}>
        <HugeiconsIcon
          aria-hidden="true"
          icon={failed || refused ? AlertCircleIcon : Message01Icon}
        />
        <AlertTitle className="flex items-center justify-between gap-2">
          <span className="min-w-0">
            {failed || refused
              ? type
                ? isKnownErrorType(type)
                  ? t(`errorType.${type}`)
                  : type
                : t("error")
              : t("detail.message")}
          </span>
          <CopyButton
            className="-my-0.5 -me-1.5 shrink-0"
            label={t("detail.copyMessage")}
            size="icon-xs"
            value={message}
          />
        </AlertTitle>
        <AlertDescription>
          {proxyText ? (
            <p className="wrap-anywhere" data-testid="request-message">
              {fillNodes(t("common:text.joinSentences"), {
                first: proxyText,
                second: (
                  <InfoHint
                    hint={<span className="whitespace-pre-wrap wrap-anywhere">{message}</span>}
                    side="bottom"
                  >
                    {t("detail.errorDetails")}
                  </InfoHint>
                ),
              })}
            </p>
          ) : (
            <p className="whitespace-pre-wrap wrap-anywhere" data-testid="request-message">
              {message}
            </p>
          )}
        </AlertDescription>
      </Alert>
    ) : null;

  const showStatus = (!failed || !messages) && Boolean(record.status);
  const statusItem: KeyValueItem = {
    label: t("detail.statusCode"),
    value: String(record.status),
  };
  const account: KeyValueItem = {
    label: t("account"),
    value:
      record.email || record.accountId ? (
        <DisplayEmail email={record.email} id={record.accountId} />
      ) : (
        <span className="text-muted-foreground">{EMPTY}</span>
      ),
    span: showStatus ? 1 : 2,
  };
  const apiKeyItem: KeyValueItem = apiKey
    ? { label: t("apiKey"), value: apiKey, mono: true }
    : { label: t("apiKey"), value: <span className="text-muted-foreground">{EMPTY}</span> };
  const facts: KeyValueItem[] = [];
  if (failed && !messages) {
    facts.push({
      label: t("error"),
      value: <ErrorPill record={record} status={false} />,
      span: 2,
    });
  }
  const path = endpointPath(record.endpoint);
  facts.push(
    path === EMPTY
      ? { label: t("endpoint"), value: <span className="text-muted-foreground">{EMPTY}</span> }
      : { label: t("endpoint"), value: path, mono: true },
  );
  if (showStatus) facts.push(statusItem);
  if (details) {
    facts.push({
      label: t("detail.client"),
      value: requestCaller(record) ? (
        <CallerLabel record={record} />
      ) : (
        <span className="text-muted-foreground">{EMPTY}</span>
      ),
    });
  }
  if (accounts) {
    facts.push(...(showStatus ? [account, apiKeyItem] : [apiKeyItem, account]));
  } else {
    const tries = requestTries(record);
    facts.push({
      label: t("attempts.title"),
      value:
        tries > 0 ? (
          formatNumber(tries, lang)
        ) : (
          <span className="text-muted-foreground">{EMPTY}</span>
        ),
    });
  }

  if (record.stopReason) {
    facts.push({ label: t("stopReason"), value: stopReasonText(record.stopReason, t) });
  }
  if (record.refusedModel) {
    facts.push({
      label: t("refusalFallback"),
      value: t("refusalFallback.after", { model: record.refusedModel }),
    });
  }
  const effort = effortText(record, t);
  if (effort) facts.push({ label: t("effort"), value: effort });

  const requestIdItem = idItem(details ? t("requestId") : t("detail.traceId"), record.requestId);
  const ids: KeyValueItem[] = accounts
    ? [
        idItem(t("detail.accountId"), record.accountId),
        idItem(t("detail.apiKeyId"), record.apiKeyId),
        requestIdItem,
        idItem(t("detail.conversationId"), record.conversationId),
      ]
    : [requestIdItem];

  return (
    <ResponsiveSheetPanel className="flex flex-col gap-4">
      {failed && messages ? notice : null}

      <NumbersCard record={record} speed={details} stats={stats} usage={!noUsage} />

      <SectionCard
        actions={
          record.id === undefined ? undefined : (
            <span className="font-mono text-muted-foreground tabular-nums">
              <span className="sr-only">{t("detail.requestId")} </span>
              <span aria-hidden="true">#</span>
              {record.id}
            </span>
          )
        }
        icon={ArrowDataTransferHorizontalIcon}
        meta={
          record.replayOf ? (
            <Badge size="sm" tone="primary">
              {t("replay.badge", { id: record.replayOf })}
            </Badge>
          ) : undefined
        }
        slim
        title={t("detail.request")}
      >
        <div className="p-4">
          <KeyValueGrid items={facts} />
        </div>
        <div className="p-4">
          <KeyValueGrid columns={1} items={ids} />
        </div>
      </SectionCard>

      {accounts ? <AttemptsCard attempts={record.attempts} /> : null}

      {failed || !messages ? null : notice}
    </ResponsiveSheetPanel>
  );
});

function idItem(label: string, value: string | undefined): KeyValueItem {
  return value
    ? { label, value, span: 2, mono: true, copy: true }
    : { label, value: <span className="text-muted-foreground">{EMPTY}</span>, span: 2 };
}

function ExactDuration({ record }: { record: RequestRecord }): JSX.Element {
  const { t, lang } = useT("requests");
  const text = formatDurationMs(record.durationMs, Boolean(record.endpoint), lang);
  const ms = Math.round(record.durationMs ?? 0);
  if (text === EMPTY || ms < 1000) return <>{text}</>;
  return (
    <>
      <span className="block truncate">{text}</span>
      <span className="block truncate font-normal text-meta text-muted-foreground">
        {t("durationExact", { n: formatNumber(ms, lang) })}
      </span>
    </>
  );
}

function exactTime(unixSec: number, lang: Lang): string {
  return dateTimeFormat(lang, { dateStyle: "medium", timeStyle: "medium" }).format(
    unixToDate(unixSec),
  );
}

function recordJson(record: RequestRecord, maskText: (text?: string) => string): string {
  return JSON.stringify(
    {
      ...record,
      email: record.email ? maskText(record.email) : record.email,
      apiKeyMasked: normalizeApiKeyMask(record.apiKeyMasked) || record.apiKeyMasked,
      message: record.message ? maskText(record.message) : record.message,
      attempts: record.attempts?.map((attempt) => ({
        ...attempt,
        email: attempt.email ? maskText(attempt.email) : attempt.email,
        message: attempt.message ? maskText(attempt.message) : attempt.message,
      })),
    },
    null,
    2,
  );
}

function NumbersCard({
  record,
  stats,
  usage,
  speed = false,
}: {
  record: RequestRecord;
  stats: StatStripItem[];
  usage: boolean;
  speed?: boolean;
}): JSX.Element {
  const { t, lang } = useT("requests");
  const headingId = useId();
  const series = [
    { label: t("tokens.input"), value: record.inTokens, color: "var(--chart-1)", note: null },
    {
      label: t("tokens.output"),
      value: record.outTokens,
      color: "var(--chart-2)",
      note: speed && outputSpeed(record) !== undefined ? <SpeedChip record={record} /> : null,
    },
  ];
  const cacheRead = record.cacheReadTokens;
  const cacheWrite = record.cacheWriteTokens;

  return (
    <Card
      aria-labelledby={headingId}
      className="@container min-w-0"
      data-slot="section-card"
      render={<section />}
    >
      <h2 className="sr-only" id={headingId}>
        {t("detail.summary")}
      </h2>
      <StatStrip items={stats} />
      {usage ? (
        <div className="border-border-subtle border-t p-4">
          <div
            aria-hidden="true"
            className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-chart-grid"
          >
            {series.map((item) =>
              item.value > 0 ? (
                <span
                  className="h-full min-w-1 basis-0 rounded-full"
                  key={item.label}
                  style={{ flexGrow: item.value, backgroundColor: item.color }}
                />
              ) : null,
            )}
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 text-sm @md:grid-cols-4">
            {series.map((item) => (
              <div className="flex min-w-0 flex-col gap-1" key={item.label}>
                <dt className="flex min-w-0 items-center gap-1.5 text-meta text-muted-foreground">
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: item.color }}
                  />
                  <span className="truncate">{item.label}</span>
                </dt>
                {item.note ? (
                  <dd className="flex flex-wrap items-baseline gap-x-1.5 tabular-nums">
                    {formatNumber(item.value, lang)}
                    <span className="text-meta">{item.note}</span>
                  </dd>
                ) : (
                  <dd className="tabular-nums">{formatNumber(item.value, lang)}</dd>
                )}
              </div>
            ))}
            <div className="flex min-w-0 flex-col gap-1">
              <dt className="truncate text-meta text-muted-foreground">{t("tokens.cacheRead")}</dt>
              <dd className="flex flex-wrap items-baseline gap-x-1.5 tabular-nums">
                {formatNumber(cacheRead, lang)}
                {cacheRead > 0 && record.inTokens > 0 ? (
                  <span className="text-meta text-muted-foreground">
                    {t("detail.ofInput", {
                      percent: formatPercent(cacheRead, record.inTokens, lang),
                    })}
                  </span>
                ) : null}
              </dd>
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <dt className="truncate text-meta text-muted-foreground">{t("tokens.cacheWrite")}</dt>
              <dd className="tabular-nums">{formatNumber(cacheWrite, lang)}</dd>
            </div>
          </dl>
        </div>
      ) : null}
    </Card>
  );
}
