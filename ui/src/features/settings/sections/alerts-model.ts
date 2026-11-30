import type {
  AlertChannel,
  AlertChannelInput,
  AlertChannelType,
  AlertsConfig,
} from "@/lib/api/alerts";

/** The server's rules for a threshold list (config.ValidateAlertThresholds). */
const MAX_THRESHOLDS = 10;
export const COOLDOWN_MIN = 1;
export const COOLDOWN_MAX = 1440;
export const MAX_CHANNELS = 20;
export const NAME_MAX = 64;
/** The server's caps on a channel's fields (proxy/alerts_api.go), in UTF-8 bytes. */
export const URL_MAX = 2048;
export const SECRET_MAX = 256;
export const CHAT_ID_MAX = 64;

type ThresholdParse = { ok: true; values: number[] } | { ok: false };

/**
 * "80, 90 100" → [80, 90, 100]: 1 to 10 whole percentages from 1 to 100, strictly ascending,
 * separated by commas or spaces. Not sorted for the user: an out-of-order list is rejected, as
 * the server rejects it.
 */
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

/**
 * What a thresholds field keeps as it is typed or pasted: digits and the separators and "%" that
 * parseThresholds reads. A letter never reaches the field.
 */
export function keepThresholdChars(text: string): string {
  return text.replace(/[^\d\s,，、;%]/g, "");
}

/** The rule fields the card edits; the thresholds as typed. */
export interface RulesForm {
  accountUsage: boolean;
  poolUsage: boolean;
  accountBanned: boolean;
  allUnavailable: boolean;
  accountThresholds: string;
  poolThresholds: string;
  poolCooldownMinutes: number | null;
  dailySummary: boolean;
  /** Minutes after midnight UTC, as the server stores it. */
  dailySummaryMinute: number;
}

/** The server's default send time: 09:00 UTC. */
const DEFAULT_SUMMARY_MINUTE = 9 * 60;

/**
 * The send times the summary offers: each whole hour of the viewer's day, as minutes after
 * midnight UTC (a zone at a half hour off UTC gets 03:30 and so on). The stored time stays in
 * the list even when it is not one of them (set through the API, or from another time zone).
 * Sorted by local time. `day` is the day the offsets are taken on (today), so daylight saving
 * applies as it does now.
 */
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

/** A UTC minute of the day as a Date on `day`, for formatting in the viewer's zone. */
export function summaryTimeDate(utcMinute: number, day: Date = new Date()): Date {
  return new Date(
    Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 0, utcMinute, 0),
  );
}

/** "07:00" for a UTC minute of the day. */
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

/**
 * Whether a field's rules are on (proxy/alerts.go evaluate): the thresholds serve their own
 * rule, and the cooldown spaces both pool alerts, pool usage and no account available.
 */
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

/**
 * The fields that fail the server's rules, in form order. A field whose rules are off is not
 * checked: nothing reads it, and its field is off too, so it cannot be fixed.
 */
export function invalidRulesFields(form: RulesForm): RulesField[] {
  return RULES_FIELDS.filter(
    (field) => rulesFieldInUse(form, field) && !validRulesField(form, field),
  );
}

/** The form with the saved value of each field its rules ignore and that holds an invalid value. */
export function withSavedUnusedFields(form: RulesForm, saved: RulesForm): RulesForm {
  const out = { ...form };
  for (const field of RULES_FIELDS) {
    if (!rulesFieldInUse(form, field) && !validRulesField(form, field)) {
      Object.assign(out, { [field]: saved[field] });
    }
  }
  return out;
}

/**
 * A channel being added or edited. Secrets start blank: the server never sends them.
 * `clearSecret` removes the saved signing secret, which a blank `secret` would keep.
 */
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

/** The server counts these caps in UTF-8 bytes, not characters. */
function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

/** The path every Feishu and Lark custom bot webhook starts with (proxy/alerts_api.go). */
const LARK_HOOK_PATH = "/open-apis/bot/v2/hook/";

/** https and a token after LARK_HOOK_PATH; any host, as Feishu, Lark and private deployments differ. */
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

/** Whether a type has a signing secret field: optional for a webhook, required for Lark. */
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

/**
 * What stops a draft from saving. `saved` is the channel being edited: a blank secret is fine
 * while the saved channel has one of the same type, since the server keeps it.
 */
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

/** What each field's own rule is called, for a server error the checks above did not catch. */
const FIELD_PROBLEM: Record<ChannelField, ChannelProblem> = {
  name: "nameTooLong",
  url: "urlInvalid",
  botToken: "botTokenInvalid",
  chatId: "chatIdInvalid",
  secret: "secretTooLong",
};

/**
 * The problem to show for a field the server rejected: "required" when the field is blank (the
 * saved value it relied on is gone), else that field's own rule, never "required" under a field
 * that is filled in.
 */
export function serverChannelProblem(field: ChannelField, draft: ChannelDraft): ChannelProblem {
  return validateChannelDraft(draft)[field] ?? FIELD_PROBLEM[field];
}

/** The saved channels as a POST sends them back: secrets blank, so the server keeps them. */
export function toChannelInputs(channels: readonly AlertChannel[]): AlertChannelInput[] {
  return channels.map((channel) => ({
    id: channel.id,
    type: channel.type,
    name: channel.name,
    enabled: channel.enabled,
    ...(channel.type === "telegram" ? { chatId: channel.chatId ?? "" } : {}),
  }));
}

/** A draft as a POST sends it: only its type's fields, trimmed; a blank secret is left out. */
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

/** The channel list with the draft put in place of its saved channel, or added at the end. */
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
