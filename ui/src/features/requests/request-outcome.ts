import type { RequestRecord } from "@/lib/api/types";
import type { TFunction } from "@/lib/i18n";

const STOP_KEYS: Record<string, string> = {
  end_turn: "stopReason.end_turn",
  tool_use: "stopReason.tool_use",
  max_tokens: "stopReason.max_tokens",
  stop_sequence: "stopReason.stop_sequence",
  model_context_window_exceeded: "stopReason.model_context_window_exceeded",
  pause_turn: "stopReason.pause_turn",
  refusal: "stopReason.refusal",
  repetition: "stopReason.repetition",
};

export function stopReasonText(reason: string, t: TFunction): string {
  const key = STOP_KEYS[reason];
  return key ? t(key) : reason;
}

export function effortText(
  record: Pick<RequestRecord, "effort" | "effortSent">,
  t: TFunction,
): string | null {
  const { effort, effortSent } = record;
  if (!effort) return null;
  if (!effortSent) return t("effort.notSent", { effort });
  return effortSent === effort ? effort : t("effort.sentAs", { effort, sent: effortSent });
}
