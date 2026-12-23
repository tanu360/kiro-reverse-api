import { AiBrain01Icon, ComputerTerminal01Icon, UsersIcon } from "@hugeicons/core-free-icons";
import { type JSX, type ReactNode, useCallback, useMemo, useState } from "react";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorState } from "@/components/shared/error-state";
import { SectionCard } from "@/components/shared/section-card";
import { SegmentedPicker } from "@/components/shared/segmented-picker";
import { TruncatedText } from "@/components/shared/truncated-text";
import {
  MIX_FOOTER,
  type MixItem,
  ModelMixPanel,
  ModelMixSkeleton,
  mixHiddenCount,
} from "@/features/overview/model-mix-card";
import { CallerLabel, isKnownClient, requestCaller } from "@/features/requests/request-client";
import { isKnownEndpoint } from "@/features/requests/request-model";
import type { ApiKeyUsageBreakdownItem } from "@/lib/api/api-key-usage";
import type { RequestRecord } from "@/lib/api/types";
import { USER_USAGE_OTHER_CLIENT } from "@/lib/api/user-panel";
import { useT } from "@/lib/i18n";
import { useDisplayEmail } from "@/lib/privacy";

type BreakdownKind = "models" | "accounts" | "clients";
type SwitchOptions = readonly (readonly [BreakdownKind, string])[];
const ADMIN_SWITCH: SwitchOptions = [
  ["models", "usage.models"],
  ["accounts", "usage.accounts"],
];
const HOLDER_SWITCH: SwitchOptions = [
  ["models", "user-panel:clients.byModel"],
  ["clients", "user-panel:clients.byClient"],
];

function callerOf(id: string): Pick<RequestRecord, "client" | "endpoint"> | null {
  if (isKnownClient(id)) return { client: id };
  if (isKnownEndpoint(id)) return { endpoint: id };
  return null;
}

interface UsageBreakdownCardProps {
  models: ApiKeyUsageBreakdownItem[] | undefined;
  accounts?: ApiKeyUsageBreakdownItem[] | undefined;
  loading: boolean;
  error?: unknown;
  onRetry?: () => void;
  retrying?: boolean;
  showAccounts?: boolean;
  title?: string;
  showClients?: boolean;
  clients?: readonly ApiKeyUsageBreakdownItem[] | undefined;
}

export function UsageBreakdownCard({
  models,
  accounts,
  loading,
  error,
  onRetry,
  retrying,
  showAccounts = true,
  title: cardTitle,
  showClients = false,
  clients,
}: UsageBreakdownCardProps): JSX.Element {
  const { t } = useT("api");
  const { t: tRequests } = useT("requests");
  const displayEmail = useDisplayEmail();
  const [chosen, setKind] = useState<BreakdownKind>("models");
  const options = showClients ? HOLDER_SWITCH : showAccounts ? ADMIN_SWITCH : null;
  const kind: BreakdownKind = options?.some(([value]) => value === chosen) ? chosen : "models";
  const source = kind === "models" ? models : kind === "accounts" ? accounts : clients;
  const icon =
    kind === "models" ? AiBrain01Icon : kind === "accounts" ? UsersIcon : ComputerTerminal01Icon;
  const view =
    kind === "models"
      ? { caption: t("usage.models"), chart: undefined, header: undefined }
      : kind === "accounts"
        ? {
            caption: t("usage.accounts"),
            chart: t("usage.accountsChart"),
            header: t("usage.account"),
          }
        : {
            caption: t("user-panel:clients.title"),
            chart: t("user-panel:clients.chart"),
            header: t("user-panel:clients.client"),
          };

  const renderClient = useCallback((item: MixItem): ReactNode => {
    const caller = callerOf(item.id);
    return caller ? (
      <CallerLabel record={caller} />
    ) : (
      <TruncatedText className="ps-4.5">{item.model}</TruncatedText>
    );
  }, []);

  const items = useMemo((): MixItem[] | undefined => {
    if (!source) return undefined;
    const name = (item: ApiKeyUsageBreakdownItem): string => {
      if (kind === "models") return item.id || t("usage.noModel");
      if (kind === "clients") {
        const caller = requestCaller(callerOf(item.id) ?? {});
        return caller ? tRequests(caller.key) : t("overview:modelMix.other");
      }
      if (!item.id) return t("usage.noAccount");
      return item.label ? displayEmail(item.label, item.id) : t("usage.deletedAccount");
    };
    return source.map((item) => ({
      id: item.id || "-",
      model: name(item),
      reqs: item.requests,
      credits: item.credits,
      tokens: item.tokens,
    }));
  }, [source, kind, t, tRequests, displayEmail]);
  const total = items?.reduce((sum, item) => sum + item.reqs, 0) ?? 0;
  const restId = kind === "clients" ? USER_USAGE_OTHER_CLIENT : undefined;
  const rest = items ? mixHiddenCount(items, restId) : 0;

  let body: JSX.Element;
  let slim = false;
  if (!items && error) {
    body = (
      <ErrorState
        error={error}
        onRetry={onRetry}
        retrying={retrying}
        title={t("usage.breakdownFailed")}
      />
    );
  } else if (loading || !items) {
    body = <ModelMixSkeleton besideFrom="xl" />;
  } else if (total === 0) {
    body = (
      <EmptyState
        description={t("usage.emptyBody")}
        icon={icon}
        title={t("usage.emptyTitle")}
        variant="compact"
      />
    );
  } else {
    slim = true;
    body = (
      <>
        {error ? (
          <ErrorState
            compact
            error={error}
            onRetry={onRetry}
            retrying={retrying}
            title={t("usage.breakdownFailed")}
          />
        ) : null}
        <ModelMixPanel
          besideFrom="xl"
          by="reqs"
          caption={view.caption}
          chartLabel={view.chart}
          key={kind}
          items={items}
          nameHeader={view.header}
          renderName={kind === "clients" ? renderClient : undefined}
          restId={restId}
        />
      </>
    );
  }

  return (
    <SectionCard
      actions={
        options ? (
          <SegmentedPicker
            items={options.map(([value, label]) => ({ value, label: t(label) }))}
            label={t("usage.breakdown")}
            onValueChange={setKind}
            value={kind}
          />
        ) : undefined
      }
      description={t("usage.byRequests")}
      descriptionVariant="inline"
      footer={
        rest > 0 ? (
          <p>
            {kind === "models"
              ? t("overview:modelMix.moreModels", { count: rest })
              : kind === "accounts"
                ? t("usage.moreAccounts", { count: rest })
                : t("user-panel:clients.more", { count: rest })}
          </p>
        ) : undefined
      }
      footerClassName={MIX_FOOTER}
      icon={icon}
      slim={slim}
      title={
        kind === "clients" ? t("user-panel:clients.title") : (cardTitle ?? t("usage.breakdown"))
      }
    >
      {body}
    </SectionCard>
  );
}
