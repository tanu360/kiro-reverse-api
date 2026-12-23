import { AiMagicIcon, Clock01Icon, ZapIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { JSX, ReactNode } from "react";
import { AmazonQLogo, AwsLogo, KiroLogo } from "@/components/shared/brand-logos";
import { OptionSelect } from "@/components/shared/option-select";
import { SettingsRow, SwitchField } from "@/components/shared/settings-rows";
import { Badge } from "@/components/ui/badge";
import { queryKeys } from "@/lib/api/query-keys";
import { endpointQuery, updateEndpointConfig } from "@/lib/api/settings";
import type { ChatApi, EndpointConfig, PreferredEndpoint } from "@/lib/api/types";
import { useT } from "@/lib/i18n";
import { useDraft } from "../lib/dirty";
import { SECTION_ID } from "./sections";
import { SaveFooter, SectionQuery, SettingsSection, useSectionSave } from "./settings-section";

const ENDPOINT_LABEL_KEYS: Record<PreferredEndpoint, string> = {
  auto: "endpointAuto",
  kiro: "endpointKiro",
  codewhisperer: "endpointCodeWhisperer",
  amazonq: "endpointAmazonQ",
};

const CHAT_API_LABEL_KEYS: Record<ChatApi, string> = {
  auto: "chatApiAuto",
  responses: "chatApiResponses",
  legacy: "chatApiLegacy",
};

/**
 * Each endpoint's mark, in the menu rows and the trigger. Automatic has no brand, so it takes a
 * muted icon. The AWS wordmark is pinned to the text colour (`text-foreground`): the rows and
 * the trigger otherwise mute an svg, and a picked row turns its text purple.
 */
const ENDPOINT_ICONS: Record<PreferredEndpoint, ReactNode> = {
  auto: <HugeiconsIcon aria-hidden="true" icon={AiMagicIcon} />,
  kiro: <KiroLogo />,
  codewhisperer: <AwsLogo className="text-foreground" />,
  amazonq: <AmazonQLogo />,
};

const CHAT_API_ICONS: Record<ChatApi, ReactNode> = {
  auto: <HugeiconsIcon aria-hidden="true" icon={AiMagicIcon} />,
  responses: <HugeiconsIcon aria-hidden="true" icon={ZapIcon} />,
  legacy: <HugeiconsIcon aria-hidden="true" icon={Clock01Icon} />,
};

export function EndpointCard(): JSX.Element {
  const { t } = useT("settings");
  const query = useQuery(endpointQuery());
  return (
    <SectionQuery id={SECTION_ID.endpoint} query={query} title={t("endpointSettings")}>
      {(config) => <EndpointForm config={config} />}
    </SectionQuery>
  );
}

const ENDPOINTS = Object.keys(ENDPOINT_LABEL_KEYS) as PreferredEndpoint[];
const CHAT_APIS = Object.keys(CHAT_API_LABEL_KEYS) as ChatApi[];
const NEW_CHAT_API: ChatApi = "responses";

function EndpointForm({ config }: { config: EndpointConfig }): JSX.Element {
  const { t } = useT("settings");
  const queryClient = useQueryClient();
  const draft = useDraft<EndpointConfig>({
    preferredEndpoint: config.preferredEndpoint || "auto",
    // Missing means on.
    endpointFallback: config.endpointFallback !== false,
    chatApi: config.chatApi ?? "auto",
  });
  const { save, feedback } = useSectionSave((body: EndpointConfig) => updateEndpointConfig(body), {
    onSaved: (sent) => {
      draft.commit(sent);
      queryClient.setQueryData(queryKeys.settings.endpoint(), sent);
      void queryClient.invalidateQueries({ queryKey: queryKeys.settings.endpoint() });
    },
  });

  // The endpoints serve only generateAssistantResponse (proxy/kiro.go callKiroLegacyAPI):
  // CreateResponse has one endpoint of its own. The select stays, turned off and saying why, and
  // keeps its value for when it applies again.
  const endpointsUnused = draft.value.chatApi === "responses";
  // Fallback always decides about the other API domain (proxy/upstream_domain.go), also when the
  // endpoints are unused or Automatic tries all three anyway, so it never turns off.
  let fallbackHint = t("endpointFallbackHint");
  if (endpointsUnused) fallbackHint = t("endpointFallbackResponses");
  else if (draft.value.preferredEndpoint === "auto") fallbackHint = t("endpointFallbackBuiltIn");

  return (
    <SettingsSection
      footer={
        <SaveFooter
          dirty={draft.dirty}
          onReload={draft.reload}
          feedback={feedback}
          serverChanged={draft.serverChanged}
        />
      }
      hint={t("endpointSettingsHint")}
      id={SECTION_ID.endpoint}
      onSubmit={() => save(draft.value)}
      title={t("endpointSettings")}
    >
      <SettingsRow
        control={
          <OptionSelect
            onChange={(chatApi) => draft.set((prev) => ({ ...prev, chatApi }))}
            options={CHAT_APIS.map((api) => ({
              value: api,
              label: t(CHAT_API_LABEL_KEYS[api]),
              icon: CHAT_API_ICONS[api],
              badge:
                api === NEW_CHAT_API ? (
                  <Badge className="shrink-0" size="sm" tone="primary">
                    {t("badgeNew")}
                  </Badge>
                ) : null,
            }))}
            value={draft.value.chatApi ?? "auto"}
          />
        }
        description={t("chatApiHint")}
        title={t("chatApi")}
      />
      <SettingsRow
        control={
          <OptionSelect
            disabled={endpointsUnused}
            onChange={(preferredEndpoint) => draft.set((prev) => ({ ...prev, preferredEndpoint }))}
            options={ENDPOINTS.map((endpoint) => ({
              value: endpoint,
              label: t(ENDPOINT_LABEL_KEYS[endpoint]),
              icon: ENDPOINT_ICONS[endpoint],
            }))}
            value={draft.value.preferredEndpoint}
          />
        }
        description={endpointsUnused ? t("endpointUnusedResponses") : t("endpointHint")}
        title={t("preferredEndpoint")}
      />
      <SwitchField
        checked={draft.value.endpointFallback}
        description={fallbackHint}
        onCheckedChange={(endpointFallback) => draft.set((prev) => ({ ...prev, endpointFallback }))}
        title={t("endpointFallback")}
      />
    </SettingsSection>
  );
}
