import type { JSX } from "react";
import { Badge } from "@/components/ui/badge";
import type { RequestRecord } from "@/lib/api/types";
import { type TFunction, useT } from "@/lib/i18n";

// The keys written out, so the locale checks see each one in use.
const STOP_KEYS: Record<string, string> = {
  end_turn: "stopReason.end_turn",
  tool_use: "stopReason.tool_use",
  max_tokens: "stopReason.max_tokens",
  stop_sequence: "stopReason.stop_sequence",
  model_context_window_exceeded: "stopReason.model_context_window_exceeded",
  pause_turn: "stopReason.pause_turn",
  refusal: "stopReason.refusal",
};

/** Why the reply ended, in words; a reason this UI does not know shows as the server sent it. */
export function stopReasonText(reason: string, t: TFunction): string {
  const key = STOP_KEYS[reason];
  return key ? t(key) : reason;
}

/** The effort the client asked for and, where Kiro got another level or none, what it got. */
export function effortText(
  record: Pick<RequestRecord, "effort" | "effortSent">,
  t: TFunction,
): string | null {
  const { effort, effortSent } = record;
  if (!effort) return null;
  if (!effortSent) return t("effort.notSent", { effort });
  return effortSent === effort ? effort : t("effort.sentAs", { effort, sent: effortSent });
}

/** Marks a reply the model refused, which the log otherwise shows as a request that succeeded. */
export function RefusedBadge({ record }: { record: RequestRecord }): JSX.Element | null {
  const { t } = useT("requests");
  if (!record.success || record.stopReason !== "refusal") return null;
  return (
    <Badge size="sm" tone="warning">
      {t("stopReason.refusal")}
    </Badge>
  );
}
