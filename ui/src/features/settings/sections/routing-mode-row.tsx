import { HugeiconsIcon } from "@hugeicons/react";
import type { JSX } from "react";
import { OptionSelect } from "@/components/shared/option-select";
import { ROW_DESCRIPTION, SettingsRow } from "@/components/shared/settings-rows";
import {
  DEFAULT_ROUTING_MODE,
  isRoutingMode,
  ROUTING_MODE_ICON,
  ROUTING_MODE_LABEL,
  ROUTING_MODES,
  useKeysWithOwnRoutingMode,
} from "@/features/accounts/use-routing-mode";
import type { Settings } from "@/lib/api/types";
import { useT } from "@/lib/i18n";
import { useInstantValue } from "./general-settings";
import { Hint, RowActionError } from "./settings-section";

/**
 * The account with the fewest requests running, weighted round-robin, strict priority order, or
 * the credits that reset first, for new requests. A missing or unknown mode reads as the default.
 * It saves as it is picked, like the affinity switch under it (useInstantValue).
 */
export function RoutingModeRow({ settings }: { settings: Settings }): JSX.Element {
  const { t } = useT("settings");
  const mode = useInstantValue(
    isRoutingMode(settings.routingMode) ? settings.routingMode : DEFAULT_ROUTING_MODE,
    (routingMode) => ({ routingMode }),
  );
  const ownModeKeys = useKeysWithOwnRoutingMode().length;
  return (
    <SettingsRow
      control={
        <OptionSelect
          onChange={mode.onChange}
          options={ROUTING_MODES.map((value) => ({
            value,
            label: t(ROUTING_MODE_LABEL[value]),
            icon: <HugeiconsIcon aria-hidden="true" icon={ROUTING_MODE_ICON[value]} />,
          }))}
          value={mode.value}
        />
      }
      description={
        mode.value === "priority" ? (
          <Hint more={t("routingMode.priorityMore")}>{t("routingMode.priorityHint")}</Hint>
        ) : mode.value === "reset_first" ? (
          <Hint more={t("routingMode.resetFirstMore")}>{t("routingMode.resetFirstHint")}</Hint>
        ) : mode.value === "least_busy" ? (
          <Hint more={t("routingMode.leastBusyMore")}>{t("routingMode.leastBusyHint")}</Hint>
        ) : (
          t("routingMode.weightedHint")
        )
      }
      notice={
        mode.failure ? (
          <RowActionError
            error={mode.failure.error}
            onDismiss={mode.failure.dismiss}
            onRetry={mode.failure.retry}
          />
        ) : null
      }
      title={t("routingMode.title")}
    >
      {ownModeKeys > 0 ? (
        <p className={ROW_DESCRIPTION}>{t("routingMode.keysOverride", { count: ownModeKeys })}</p>
      ) : null}
    </SettingsRow>
  );
}
