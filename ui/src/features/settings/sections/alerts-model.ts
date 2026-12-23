import type {
  AlertChannel,
  AlertChannelInput,
  AlertChannelType,
  AlertsConfig,
} from "@/lib/api/alerts";

const MAX_THRESHOLDS = 10;
export const COOLDOWN_MIN = 1;
export const COOLDOWN_MAX = 1440;
export const MAX_CHANNELS = 20;
export const NAME_MAX = 64;
export const URL_MAX = 2048;
export const SECRET_MAX = 256;
export const CHAT_ID_MAX = 64;

type ThresholdParse = { ok: true; values: number[] } | { ok: false };

export function parseThresholds(text: string): ThresholdParse {
  const parts = text
    .trim()
    .split(/[\s,，、;]+/)
    .filter(Boolean);
  if (parts.length === 0 || parts.length > MAX_THRESHOLDS) return { ok: false };
  const values: number[] = [];
  for (const part of parts) {
    const cleaned = part.replace(/%$/, "");
    if (!/^\d{1,3}$/.test(cleaned)) return { ok: false };
    const value = Number(cleaned);
    if (value < 1 || value > 100) return { ok: false };
    const previous = values[values.length - 1];
    if (previous !== undefined && value <= previous) return { ok: false };
    values.push(value);
  }
  return { ok: true, values };
}

export function formatThresholds(values: readonly number[]): string {
  return values.join(", ");
}

export function keepThresholdChars(text: string): string {
  return text.replace(/[^\d\s,，、;%]/g, "");
}

export interface RulesForm {
  accountUsage: boolean;
  poolUsage: boolean;
  accountBanned: boolean;
  allUnavailable: boolean;
  accountThresholds: string;
  poolThresholds: string;
  poolCooldownMinutes: number | null;
  dailySummary: boolean;
  dailySummaryMinute: number;
}

const DEFAULT_SUMMARY_MINUTE = 9 * 60;

export function summaryTimeOptions(stored: number, day: Date = new Date()): number[] {
  const minutes = new Set<number>();
  for (let hour = 0; hour < 24; hour++) {
    const local = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, 0, 0);
    minutes.add(local.getUTCHours() * 60 + local.getUTCMinutes());
  }
  minutes.add(stored);
  const localMinute = (utc: number) => {
    const offset = -day.getTimezoneOffset();
    return (((utc + offset) % 1440) + 1440) % 1440;
  };
  return [...minutes].sort((a, b) => localMinute(a) - localMinute(b));
}

export function summaryTimeDate(utcMinute: number, day: Date = new Date()): Date {
  return new Date(
    Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 0, utcMinute, 0),
  );
}

export function formatUtcMinute(utcMinute: number): string {
  const h = Math.floor(utcMinute / 60);
  const m = utcMinute % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function rulesForm(config: AlertsConfig): RulesForm {
  return {
    accountUsage: config.accountUsage,
    poolUsage: config.poolUsage,
    accountBanned: config.accountBanned,
    allUnavailable: config.allUnavailable,
    accountThresholds: formatThresholds(config.accountThresholds ?? []),
    poolThresholds: formatThresholds(config.poolThresholds ?? []),
    poolCooldownMinutes: config.poolCooldownMinutes,
    dailySummary: config.dailySummary ?? false,
    dailySummaryMinute: config.dailySummaryMinute ?? DEFAULT_SUMMARY_MINUTE,
  };
}

export type RulesField = "accountThresholds" | "poolThresholds" | "poolCooldownMinutes";

function validCooldown(value: number | null): value is number {
  return (
    value !== null && Number.isInteger(value) && value >= COOLDOWN_MIN && value <= COOLDOWN_MAX
  );
}

export function rulesFieldInUse(form: RulesForm, field: RulesField): boolean {
  switch (field) {
    case "accountThresholds":
      return form.accountUsage;
    case "poolThresholds":
      return form.poolUsage;
    case "poolCooldownMinutes":
      return form.poolUsage || form.allUnavailable;
  }
}

function validRulesField(form: RulesForm, field: RulesField): boolean {
  if (field === "poolCooldownMinutes") return validCooldown(form.poolCooldownMinutes);
  return parseThresholds(form[field]).ok;
}

const RULES_FIELDS: RulesField[] = ["accountThresholds", "poolThresholds", "poolCooldownMinutes"];

export function invalidRulesFields(form: RulesForm): RulesField[] {
  return RULES_FIELDS.filter(
    (field) => rulesFieldInUse(form, field) && !validRulesField(form, field),
  );
}

export function withSavedUnusedFields(form: RulesForm, saved: RulesForm): RulesForm {
  const out = { ...form };
  for (const field of RULES_FIELDS) {
    if (!rulesFieldInUse(form, field) && !validRulesField(form, field)) {
      Object.assign(out, { [field]: saved[field] });
    }
  }
  return out;
}

export interface ChannelDraft {
  id?: string;
  type: AlertChannelType;
  name: string;
  enabled: boolean;
  url: string;
  botToken: string;
  chatId: string;
  secret: string;
  clearSecret: boolean;
}

export function newChannelDraft(type: AlertChannelType = "webhook"): ChannelDraft {
  return {
    type,
    name: "",
    enabled: true,
    url: "",
    botToken: "",
    chatId: "",
    secret: "",
    clearSecret: false,
  };
}

export function channelDraft(channel: AlertChannel): ChannelDraft {
  return {
    id: channel.id,
    type: channel.type,
    name: channel.name,
    enabled: channel.enabled,
    url: "",
    botToken: "",
    chatId: channel.chatId ?? "",
    secret: "",
    clearSecret: false,
  };
}

export type ChannelField = "name" | "url" | "botToken" | "chatId" | "secret";
export type ChannelProblem =
  | "required"
  | "urlInvalid"
  | "larkUrlInvalid"
  | "urlTooLong"
  | "nameTooLong"
  | "botTokenInvalid"
  | "chatIdInvalid"
  | "secretTooLong";
export type ChannelErrors = Partial<Record<ChannelField, ChannelProblem>>;

const TELEGRAM_TOKEN = /^\d+:[A-Za-z0-9_-]+$/;
const WHITESPACE = /[ \t\r\n]/;

// The server counts these caps in UTF-8 bytes, not characters.
function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

const LARK_HOOK_PATH = "/open-apis/bot/v2/hook/";

function isLarkUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !url.pathname.startsWith(LARK_HOOK_PATH)) return false;
    const token = url.pathname.slice(LARK_HOOK_PATH.length);
    return token !== "" && !token.includes("/");
  } catch {
    return false;
  }
}

export function hasSigningSecret(type: AlertChannelType): boolean {
  return type === "webhook" || type === "lark";
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && url.host !== "";
  } catch {
    return false;
  }
}

export function validateChannelDraft(draft: ChannelDraft, saved?: AlertChannel): ChannelErrors {
  const errors: ChannelErrors = {};
  const sameType = saved !== undefined && saved.type === draft.type;
  if (draft.name.trim().length > NAME_MAX) errors.name = "nameTooLong";
  if (draft.type === "telegram") {
    const token = draft.botToken.trim();
    if (!token && !(sameType && saved.botTokenSet)) errors.botToken = "required";
    else if (token && (byteLength(token) > SECRET_MAX || !TELEGRAM_TOKEN.test(token))) {
      errors.botToken = "botTokenInvalid";
    }
    const chatId = draft.chatId.trim();
    if (!chatId) errors.chatId = "required";
    else if (byteLength(chatId) > CHAT_ID_MAX || WHITESPACE.test(chatId)) {
      errors.chatId = "chatIdInvalid";
    }
  } else {
    const url = draft.url.trim();
    if (!url && !(sameType && saved.urlSet)) errors.url = "required";
    else if (url && byteLength(url) > URL_MAX) errors.url = "urlTooLong";
    else if (url && !isHttpUrl(url)) errors.url = "urlInvalid";
    else if (url && draft.type === "lark" && !isLarkUrl(url)) errors.url = "larkUrlInvalid";
    const secret = draft.secret.trim();
    if (draft.type === "lark" && !secret && !(sameType && saved.secretSet)) {
      errors.secret = "required";
    } else if (hasSigningSecret(draft.type) && byteLength(secret) > SECRET_MAX) {
      errors.secret = "secretTooLong";
    }
  }
  return errors;
}

const FIELD_PROBLEM: Record<ChannelField, ChannelProblem> = {
  name: "nameTooLong",
  url: "urlInvalid",
  botToken: "botTokenInvalid",
  chatId: "chatIdInvalid",
  secret: "secretTooLong",
};

export function serverChannelProblem(field: ChannelField, draft: ChannelDraft): ChannelProblem {
  return validateChannelDraft(draft)[field] ?? FIELD_PROBLEM[field];
}

export function toChannelInputs(channels: readonly AlertChannel[]): AlertChannelInput[] {
  return channels.map((channel) => ({
    id: channel.id,
    type: channel.type,
    name: channel.name,
    enabled: channel.enabled,
    ...(channel.type === "telegram" ? { chatId: channel.chatId ?? "" } : {}),
  }));
}

function draftInput(draft: ChannelDraft): AlertChannelInput {
  const input: AlertChannelInput = {
    ...(draft.id ? { id: draft.id } : {}),
    type: draft.type,
    name: draft.name.trim(),
    enabled: draft.enabled,
  };
  if (draft.type === "telegram") {
    if (draft.botToken.trim()) input.botToken = draft.botToken.trim();
    input.chatId = draft.chatId.trim();
  } else {
    if (draft.url.trim()) input.url = draft.url.trim();
    if (hasSigningSecret(draft.type) && draft.secret.trim()) input.secret = draft.secret.trim();
    else if (draft.type === "webhook" && draft.clearSecret) input.clearSecret = true;
  }
  return input;
}

export function withDraft(
  channels: readonly AlertChannel[],
  draft: ChannelDraft,
): { inputs: AlertChannelInput[]; index: number } {
  const inputs = toChannelInputs(channels);
  const at = draft.id ? channels.findIndex((channel) => channel.id === draft.id) : -1;
  if (at < 0) return { inputs: [...inputs, draftInput(draft)], index: inputs.length };
  inputs[at] = draftInput(draft);
  return { inputs, index: at };
}
