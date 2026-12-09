import type { TParams } from "@/lib/i18n";
import type { SectionId } from "../sections/sections";

/**
 * One row of a card as the settings search knows it: the locale keys of the row's title and
 * description, exactly as the card renders them (keys of the settings namespace, or `ns:key`).
 * A description with placeholders the card fills at run time (a limit, a link) is left out, unless
 * its values are fixed text such as an API path (`params`).
 */
export interface SearchRow {
  titleKey: string;
  hintKey?: string;
  params?: TParams;
}

export interface SectionSearch {
  /** The card's own description under its title. */
  hintKey?: string;
  /** Its rows in card order. A card built of user data (mappings, headers) lists none. */
  rows: readonly SearchRow[];
}

/**
 * What the settings search finds in each card, beside the card's title (sections.ts). A card that
 * gains or renames a row updates its entry here; settings-search.test.ts checks every key.
 */
export const SECTION_SEARCH: Record<SectionId, SectionSearch> = {
  "settings-usage": {
    rows: [
      { titleKey: "allowOverUsage", hintKey: "allowOverUsageHint" },
      { titleKey: "usageRefresh.title", hintKey: "usageRefresh.hint" },
    ],
  },
  "settings-stream-integrity": {
    rows: [{ titleKey: "lenientStreamIntegrity", hintKey: "lenientStreamIntegrityHint" }],
  },
  "settings-routing": {
    rows: [
      { titleKey: "routingMode.title" },
      { titleKey: "sessionAffinity", hintKey: "sessionAffinityHint" },
      { titleKey: "rpmLimit", hintKey: "rpmLimitHint" },
      { titleKey: "rpmLimitPerMinute" },
    ],
  },
  "settings-auto-continue": {
    rows: [{ titleKey: "autoContinueEnable" }, { titleKey: "autoContinueMax" }],
  },
  "settings-tool-history": {
    rows: [{ titleKey: "structuredToolHistory", hintKey: "structuredToolHistoryHint" }],
  },
  "settings-image-resize": {
    rows: [
      { titleKey: "imageResizeEnable", hintKey: "imageResizeHint" },
      { titleKey: "imageResizeMaxDimension" },
      { titleKey: "imageResizeMaxKB" },
    ],
  },
  "settings-thinking": {
    hintKey: "thinkingHint",
    rows: [
      {
        titleKey: "thinkingSuffix",
        hintKey: "thinkingSuffixHint",
        params: { example: "claude-sonnet-4.5-thinking" },
      },
      {
        titleKey: "openaiFormat",
        hintKey: "openaiFormatHint",
        params: { path: "/v1/chat/completions" },
      },
      { titleKey: "claudeFormat", hintKey: "claudeFormatHint", params: { path: "/v1/messages" } },
    ],
  },
  "settings-model-mappings": { hintKey: "modelMappingsHint", rows: [] },
  "settings-endpoint": {
    hintKey: "endpointSettingsHint",
    rows: [
      { titleKey: "chatApi", hintKey: "chatApiHint" },
      { titleKey: "preferredEndpoint", hintKey: "endpointHint" },
      { titleKey: "endpointFallback", hintKey: "endpointFallbackHint" },
    ],
  },
  "settings-upstream": {
    hintKey: "upstream.hint",
    rows: [
      { titleKey: "upstream.domain", hintKey: "upstream.domainHint" },
      { titleKey: "upstream.apiRegion", hintKey: "upstream.apiRegionHint" },
      { titleKey: "upstream.authRegion", hintKey: "upstream.authRegionHint" },
    ],
  },
  "settings-public-link": {
    hintKey: "publicLink.hint",
    rows: [
      { titleKey: "publicLink.switch" },
      { titleKey: "publicLink.account", hintKey: "publicLink.accountHint" },
      { titleKey: "publicLink.link", hintKey: "publicLink.linkHint" },
      { titleKey: "publicLink.status" },
      { titleKey: "publicLink.setup" },
      { titleKey: "publicLink.deviceName" },
    ],
  },
  "settings-outbound-proxy": { hintKey: "proxyHint", rows: [] },
  "settings-proxy-pool": {
    hintKey: "proxy-pool:card.hint",
    rows: [
      { titleKey: "proxy-pool:card.modeTitle", hintKey: "proxy-pool:card.modeHint" },
      { titleKey: "proxy-pool:card.fallbackTitle", hintKey: "proxy-pool:card.fallbackHint" },
      { titleKey: "proxy-pool:card.intervalTitle", hintKey: "proxy-pool:card.intervalHint" },
      { titleKey: "proxy-pool:detected.title", hintKey: "proxy-pool:detected.hint" },
    ],
  },
  "settings-response-headers": { hintKey: "responseHeadersHint", rows: [] },
  "settings-server-log": { rows: [{ titleKey: "serverLog.level" }] },
  "settings-metrics": {
    hintKey: "metrics.hint",
    rows: [
      { titleKey: "metrics.switch", hintKey: "metrics.switchHint" },
      { titleKey: "metrics.endpoint", hintKey: "metrics.endpointHint" },
      { titleKey: "metrics.token", hintKey: "metrics.tokenHint" },
    ],
  },
  "settings-admin-password": {
    hintKey: "adminPasswordHint",
    rows: [{ titleKey: "newPassword", hintKey: "newPasswordHint" }],
  },
  "settings-two-factor": {
    hintKey: "twoFactor.hint",
    rows: [{ titleKey: "twoFactor.signIn" }, { titleKey: "twoFactor.recoveryTitle" }],
  },
  "settings-prompt-filter": {
    hintKey: "promptFilterHint",
    rows: [
      { titleKey: "filterClaudeCode", hintKey: "filterClaudeCodeHint" },
      { titleKey: "filterEnvNoise", hintKey: "filterEnvNoiseHint" },
      {
        titleKey: "filterStripBoundaries",
        hintKey: "filterStripBoundariesHint",
        params: { start: "--- SYSTEM PROMPT ---", end: "--- END SYSTEM PROMPT ---" },
      },
      { titleKey: "customRules", hintKey: "customRulesHint", params: { group: "$1" } },
    ],
  },
  "settings-self-heal": {
    rows: [
      { titleKey: "selfHeal.enable", hintKey: "selfHeal.hint" },
      { titleKey: "selfHeal.interval" },
      { titleKey: "selfHeal.rounds" },
      { titleKey: "selfHeal.status" },
    ],
  },
  "settings-alerts": {
    hintKey: "alerts:description",
    rows: [
      { titleKey: "alerts:channels", hintKey: "alerts:channelsHint" },
      { titleKey: "alerts:rulesHeading", hintKey: "alerts:rulesHint" },
      { titleKey: "alerts:accountUsage", hintKey: "alerts:accountUsageHint" },
      { titleKey: "alerts:accountThresholds", hintKey: "alerts:thresholdsHint" },
      { titleKey: "alerts:poolUsage", hintKey: "alerts:poolUsageHint" },
      { titleKey: "alerts:poolThresholds", hintKey: "alerts:thresholdsHint" },
      { titleKey: "alerts:accountBanned", hintKey: "alerts:accountBannedHint" },
      { titleKey: "alerts:allUnavailable", hintKey: "alerts:allUnavailableHint" },
      { titleKey: "alerts:poolCooldown", hintKey: "alerts:poolCooldownHint" },
      { titleKey: "alerts:dailySummary", hintKey: "alerts:dailySummaryHint" },
      { titleKey: "alerts:dailySummaryTime" },
      { titleKey: "alerts:dailySummaryTestTitle", hintKey: "alerts:dailySummaryTestHint" },
    ],
  },
  "settings-log-retention": {
    rows: [{ titleKey: "logRetentionDays" }, { titleKey: "logRetentionStatus" }],
  },
  "settings-danger-zone": { rows: [{ titleKey: "statistics", hintKey: "resetStatsHint" }] },
};
