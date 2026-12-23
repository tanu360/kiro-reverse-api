import type { SectionId } from "../sections/sections";

/**
 * The rows of each card the settings search finds, beside the card's own title (sections.ts): the
 * locale keys of the row titles in card order, exactly as the card renders them (keys of the
 * settings namespace, or `ns:key`). A card built of user data (mappings, headers) lists none. A
 * card that gains or renames a row updates its entry here; search.test.ts checks every key.
 */
export const SECTION_SEARCH: Record<SectionId, readonly string[]> = {
  "settings-usage": ["allowOverUsage", "usageRefresh.title"],
  "settings-stream-integrity": ["lenientStreamIntegrity", "stopRepetition"],
  "settings-routing": ["routingMode.title", "sessionAffinity", "rpmLimit", "rpmLimitPerMinute"],
  "settings-auto-continue": ["autoContinueEnable", "autoContinueMax"],
  "settings-tool-history": ["structuredToolHistory"],
  "settings-image-resize": ["imageResizeEnable", "imageResizeMaxDimension", "imageResizeMaxKB"],
  "settings-thinking": ["thinkingSuffix", "openaiFormat", "claudeFormat"],
  "settings-model-mappings": [],
  "settings-refusal-fallback": ["refusalFallbackModel"],
  "settings-endpoint": ["chatApi", "preferredEndpoint", "endpointFallback"],
  "settings-upstream": ["upstream.domain", "upstream.apiRegion", "upstream.authRegion"],
  "settings-public-link": [
    "publicLink.switch",
    "publicLink.account",
    "publicLink.link",
    "publicLink.status",
    "publicLink.setup",
    "publicLink.deviceName",
  ],
  "settings-outbound-proxy": [],
  "settings-proxy-pool": [
    "proxy-pool:card.modeTitle",
    "proxy-pool:card.fallbackTitle",
    "proxy-pool:card.intervalTitle",
    "proxy-pool:detected.title",
  ],
  "settings-response-headers": [],
  "settings-server-log": ["serverLog.level"],
  "settings-metrics": ["metrics.switch", "metrics.endpoint", "metrics.token"],
  "settings-admin-password": ["newPassword"],
  "settings-two-factor": ["twoFactor.signIn", "twoFactor.recoveryTitle"],
  "settings-prompt-filter": [
    "filterClaudeCode",
    "filterEnvNoise",
    "filterStripBoundaries",
    "customRules",
  ],
  "settings-self-heal": [
    "selfHeal.enable",
    "selfHeal.interval",
    "selfHeal.rounds",
    "selfHeal.status",
  ],
  "settings-alerts": [
    "alerts:channels",
    "alerts:rulesHeading",
    "alerts:accountUsage",
    "alerts:accountThresholds",
    "alerts:poolUsage",
    "alerts:poolThresholds",
    "alerts:accountBanned",
    "alerts:allUnavailable",
    "alerts:poolCooldown",
    "alerts:dailySummary",
    "alerts:dailySummaryTime",
    "alerts:dailySummaryTestTitle",
  ],
  "settings-log-retention": ["logRetentionDays", "logRetentionStatus"],
  "settings-danger-zone": ["statistics"],
};
