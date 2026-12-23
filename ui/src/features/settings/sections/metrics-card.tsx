import { RefreshIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type JSX, useId, useRef, useState } from "react";
import { CodeBlock } from "@/components/shared/code-block";
import { CopyField } from "@/components/shared/code-field";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { SettingsRow, SwitchField } from "@/components/shared/settings-rows";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { announce } from "@/lib/announce";
import { type MetricsSettings, metricsQuery, updateMetricsSettings } from "@/lib/api/metrics";
import { queryKeys } from "@/lib/api/query-keys";
import { useT } from "@/lib/i18n";
import { SECTION_ID } from "./sections";
import { Hint, RowActionError, SectionQuery, SettingsGroup } from "./settings-section";

export function MetricsCard(): JSX.Element {
  const { t } = useT("settings");
  const query = useQuery(metricsQuery());
  return (
    <SectionQuery id={SECTION_ID.metrics} query={query} title={t("metrics.title")}>
      {(settings) => <MetricsPanel settings={settings} />}
    </SectionQuery>
  );
}

export function maskMetricsToken(token: string): string {
  return token.length > 16 ? `${token.slice(0, 8)}****${token.slice(-4)}` : token;
}

export function scrapeConfig(origin: string, path: string, token: string): string {
  const url = new URL(origin);
  return [
    "scrape_configs:",
    "  - job_name: kiro-proxy",
    `    scheme: ${url.protocol.replace(":", "")}`,
    `    metrics_path: ${path}`,
    "    authorization:",
    "      type: Bearer",
    `      credentials: ${token}`,
    "    static_configs:",
    `      - targets: ["${url.host}"]`,
  ].join("\n");
}

function MetricsPanel({ settings }: { settings: MetricsSettings }): JSX.Element {
  const { t } = useT("settings");
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const urlLabel = useId();
  const tokenLabel = useId();
  const [pending, setPending] = useState<boolean | null>(null);
  const regenerateRef = useRef<HTMLButtonElement>(null);
  const save = useMutation({
    mutationFn: updateMetricsSettings,
    onSuccess: (next, body) => {
      queryClient.setQueryData(queryKeys.settings.metrics(), next);
      announce(body.regenerate ? t("metrics.regenerated") : t("common:form.saved"));
    },
    onSettled: () => {
      setPending(null);
    },
  });
  const failed = save.isError ? save.variables : undefined;
  const setEnabled = (next: boolean) => {
    setPending(next);
    save.mutate({ enabled: next });
  };
  const enabled = pending ?? settings.enabled;
  const origin = window.location.origin;
  const endpoint = `${origin}${settings.path}`;

  const regenerate = async () => {
    const confirmed = await confirm({
      title: t("metrics.regenerateTitle"),
      description: t("metrics.regenerateBody"),
      confirmLabel: t("metrics.regenerate"),
    });
    if (confirmed) save.mutate({ regenerate: true });
  };

  return (
    <SettingsGroup
      description={t("metrics.hint")}
      id={SECTION_ID.metrics}
      title={t("metrics.title")}
    >
      <SwitchField
        checked={enabled}
        description={<Hint more={t("metrics.more")}>{t("metrics.switchHint")}</Hint>}
        disabled={save.isPending}
        notice={
          failed?.enabled !== undefined ? (
            <RowActionError
              error={save.error}
              onDismiss={save.reset}
              onRetry={() => {
                setEnabled(failed.enabled === true);
              }}
            />
          ) : null
        }
        onCheckedChange={setEnabled}
        title={t("metrics.switch")}
      />
      {settings.enabled && settings.token ? (
        <>
          <SettingsRow
            control={<CopyField labelledBy={urlLabel} multiline value={endpoint} />}
            description={t("metrics.endpointHint")}
            title={<span id={urlLabel}>{t("metrics.endpoint")}</span>}
          />
          <SettingsRow
            control={
              <CopyField
                actions={
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          aria-label={t("metrics.regenerate")}
                          loading={save.isPending && pending === null}
                          onClick={() => void regenerate()}
                          ref={regenerateRef}
                          size="icon-sm"
                          variant="quiet"
                        />
                      }
                    >
                      <HugeiconsIcon icon={RefreshIcon} aria-hidden="true" />
                    </TooltipTrigger>
                    <TooltipPopup>{t("metrics.regenerate")}</TooltipPopup>
                  </Tooltip>
                }
                copiedMessage={t("metrics.tokenCopied")}
                display={maskMetricsToken(settings.token)}
                labelledBy={tokenLabel}
                multiline
                value={settings.token}
              />
            }
            description={t("metrics.tokenHint")}
            notice={
              failed?.regenerate ? (
                <RowActionError
                  error={save.error}
                  focusTarget={regenerateRef}
                  onDismiss={save.reset}
                  onRetry={() => {
                    save.mutate({ regenerate: true });
                  }}
                />
              ) : null
            }
            title={<span id={tokenLabel}>{t("metrics.token")}</span>}
          />
          <div className="p-4">
            <CodeBlock
              code={scrapeConfig(origin, settings.path, maskMetricsToken(settings.token))}
              copyLabel={t("metrics.copyScrape")}
              copyValue={scrapeConfig(origin, settings.path, settings.token)}
              language="yaml"
              title={t("metrics.scrapeTitle")}
            />
          </div>
        </>
      ) : null}
    </SettingsGroup>
  );
}
