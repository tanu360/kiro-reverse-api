import { type Lang, type TFunction, useT } from "@/lib/i18n";

const UI_NAMESPACE = "ui";

export function useUiT(): { t: TFunction; lang: Lang } {
  return useT(UI_NAMESPACE);
}
