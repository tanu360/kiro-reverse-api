import {
  Delete02Icon,
  KeyRoundIcon,
  SquareUnlock02Icon,
  UnavailableIcon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { useCallback } from "react";
import type { ApiKeyUsageKind } from "@/lib/api/api-key-usage";
import { useT } from "@/lib/i18n";
import { useMaskText } from "@/lib/privacy";

export interface UsageIdentity {
  kind: ApiKeyUsageKind;
  name?: string;
  keyMasked?: string;
}

interface UsageLabel {
  title: string;
  named: boolean;
  keyMasked: string;
  hint: string;
  icon: IconSvgElement;
  group: boolean;
}

export function useUsageLabel(): (identity: UsageIdentity) => UsageLabel {
  const { t } = useT("api");
  const maskText = useMaskText();
  return useCallback(
    (identity: UsageIdentity): UsageLabel => {
      const keyMasked = identity.keyMasked ?? "";
      switch (identity.kind) {
        case "none":
          return {
            title: t("usage.noKey"),
            named: true,
            keyMasked: "",
            hint: t("usage.noKeyHint"),
            icon: SquareUnlock02Icon,
            group: true,
          };
        case "invalid":
          return {
            title: t("usage.invalidKey"),
            named: true,
            keyMasked: "",
            hint: t("usage.invalidKeyHint"),
            icon: UnavailableIcon,
            group: true,
          };
        case "deleted":
          return {
            title: t("usage.deletedKey"),
            named: true,
            keyMasked,
            hint: t("usage.deletedKeyHint"),
            icon: Delete02Icon,
            group: true,
          };
        default:
          return {
            title: identity.name ? maskText(identity.name) : t("keys.unnamed"),
            named: Boolean(identity.name),
            keyMasked,
            hint: "",
            icon: KeyRoundIcon,
            group: false,
          };
      }
    },
    [t, maskText],
  );
}
