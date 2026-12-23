import { useQuery } from "@tanstack/react-query";
import { type JSX, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { poolHasEligibleProxy, routesThroughPool } from "@/features/proxy-pool/lib/pool-model";
import { PoolProxyValue } from "@/features/proxy-pool/pool-assignment";
import { proxyPoolQuery } from "@/lib/api/proxy-pool";
import { proxyQuery } from "@/lib/api/settings";
import type { Account } from "@/lib/api/types";
import { useT } from "@/lib/i18n";
import { hasMaskedProxyPassword, isValidProxyUrl, proxyDisplayUrl } from "../account-model";
import { EditableFieldRow, useSaveAccountField } from "./detail-section";

export function ProxyRow({ account }: { account: Account }): JSX.Element {
  const { t } = useT("accounts");
  const save = useSaveAccountField(account.id);
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(account.proxyURL);
  const [error, setError] = useState<string | null>(null);
  const pooled = routesThroughPool(useQuery(proxyPoolQuery()).data);

  const onSubmit = () => {
    const proxyURL = value.trim();
    if (!isValidProxyUrl(proxyURL)) {
      setError(t("detail.proxyFormatError"));
      return;
    }
    setError(null);
    save.mutate(
      { proxyURL },
      {
        onSuccess: () => {
          setOpen(false);
        },
      },
    );
  };

  return (
    <EditableFieldRow
      onEdit={() => {
        setValue(account.proxyURL);
        setError(null);
        setOpen(true);
      }}
      onOpenChange={setOpen}
      onSubmit={onSubmit}
      open={open}
      save={save}
      title={t("detail.proxyURL")}
      value={<ProxyValue accountId={account.id} proxyURL={account.proxyURL} />}
      wide
    >
      <Field invalid={error !== null}>
        <FieldLabel className="sr-only">{t("detail.proxyURL")}</FieldLabel>
        <Input
          maxLength={2048}
          autoComplete="off"
          onChange={(event) => {
            setValue(event.target.value);
            if (error) setError(null);
          }}
          placeholder={t("detail.proxyURLPlaceholder")}
          spellCheck={false}
          value={value}
          variant="code"
        />
        {error ? <FieldError match>{error}</FieldError> : null}
        <FieldDescription>
          {t(pooled ? "detail.proxyHintPool" : "detail.proxyHint")}
        </FieldDescription>
        {hasMaskedProxyPassword(account.proxyURL) ? (
          <FieldDescription>{t("detail.proxyPasswordKept")}</FieldDescription>
        ) : null}
      </Field>
    </EditableFieldRow>
  );
}

function ProxyValue({ accountId, proxyURL }: { accountId: string; proxyURL: string }): JSX.Element {
  const { t } = useT("accounts");
  const global = useQuery({ ...proxyQuery(), enabled: !proxyURL }).data;
  const pool = useQuery({ ...proxyPoolQuery(), enabled: !proxyURL }).data;
  if (proxyURL) return <span className="font-mono">{proxyDisplayUrl(proxyURL)}</span>;
  // With no eligible proxy the pool uses its fallback, or fails (proxypool Resolve).
  const fallback = routesThroughPool(pool) && !poolHasEligibleProxy(pool);
  if (routesThroughPool(pool) && !fallback) {
    return <PoolProxyValue accountId={accountId} view={pool} />;
  }
  if (fallback && !pool.directFallback) {
    return <span className="min-w-0 text-destructive-foreground">{t("detail.proxyPoolNone")}</span>;
  }
  return (
    <span className="flex min-w-0 items-center gap-2">
      {global === undefined ? null : global.proxyURL ? (
        <span className="min-w-0 truncate font-mono">{proxyDisplayUrl(global.proxyURL)}</span>
      ) : (
        <span className="min-w-0 truncate">{t("detail.proxyDirect")}</span>
      )}
      <Badge size="sm" tone="neutral">
        {t(fallback ? "detail.proxyFallback" : "detail.proxyGlobal")}
      </Badge>
    </span>
  );
}
