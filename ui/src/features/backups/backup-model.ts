import { serverDataText, serverErrorCode } from "@/lib/api/server-errors";
import type { BackupCadence, BackupEntry, BackupSchedule } from "@/lib/api/types";
import { EMPTY, formatBytes, formatDateTime, formatNumber } from "@/lib/format";
import type { Lang, TFunction, TParams } from "@/lib/i18n";

// The server caps request bodies at 32 MiB and answers a larger one with a plain 413.
export const MAX_UPLOAD_BYTES = 32 * 1024 * 1024;

export const KEEP_MIN = 1;
export const KEEP_MAX = 200;
const KEEP_DEFAULT = 50;

export const CADENCES: readonly BackupCadence[] = ["hourly", "daily", "weekly"];

const UPLOAD_PREFIX = "upload ";
const RESTORE_PREFIX = "auto before restore ";
const SCHEDULED_NOTE = /^auto-(hourly|daily|weekly)$/;
const MANUAL_NOTE = /^manual backup \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
// Must match the merge backup note in proxy/account_dedup.go.
const MERGE_NOTE = "before merging duplicate accounts";
const MERGE_KIND = "pre-merge";

type BackupTone = "primary" | "neutral" | "warning";

export interface ScheduleForm {
  enabled: boolean;
  cadence: BackupCadence;
  keep: number;
}

const pad = (value: number) => String(value).padStart(2, "0");

export function manualNote(date: Date): string {
  const day = `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  return `manual backup ${day} ${time}`;
}

// A legacy keep above 200 is accepted only if sent back unchanged.
export function clampKeep(value: number, stored: number = KEEP_DEFAULT): number {
  if (!Number.isFinite(value)) return stored;
  const whole = Math.round(value);
  if (whole === stored) return stored;
  return Math.min(KEEP_MAX, Math.max(KEEP_MIN, whole));
}

export function keepMax(stored: number): number {
  return Math.max(KEEP_MAX, stored);
}

function isCadence(value: unknown): value is BackupCadence {
  return CADENCES.includes(value as BackupCadence);
}

// Schedule fields are omitempty: {} means off and daily.
export function scheduleForm(schedule: BackupSchedule): ScheduleForm {
  return {
    enabled: Boolean(schedule.enabled),
    cadence: isCadence(schedule.cadence) ? schedule.cadence : "daily",
    keep: schedule.keep && schedule.keep > 0 ? schedule.keep : KEEP_DEFAULT,
  };
}

export function scheduleDirty(
  initial: ScheduleForm,
  current: { enabled: boolean; cadence: BackupCadence; keep: number | null },
): boolean {
  if (current.keep === null) return true;
  return (
    current.enabled !== initial.enabled ||
    current.cadence !== initial.cadence ||
    clampKeep(current.keep, initial.keep) !== initial.keep
  );
}

const CADENCE_NOTE: Record<BackupCadence, string> = {
  hourly: "noteEveryHour",
  daily: "noteEveryDay",
  weekly: "noteEveryWeek",
};

// Date.UTC rolls month 13 or hour 25 over, so read the fields back and compare.
function backupIdTime(id: string): number | null {
  const match = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-/.exec(id);
  if (!match) return null;
  const [, y, mo, d, h, mi, s] = match.map(Number);
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== mo - 1 ||
    date.getUTCDate() !== d ||
    date.getUTCHours() !== h ||
    date.getUTCMinutes() !== mi ||
    date.getUTCSeconds() !== s
  ) {
    return null;
  }
  return date.getTime() / 1000;
}

const KIND_KEYS: Record<string, string> = {
  manual: "kindManual",
  scheduled: "kindScheduled",
  auto: "kindAuto",
  "pre-restore": "kindPreRestore",
  [MERGE_KIND]: "kindPreMerge",
};

export function backupKind(entry: Pick<BackupEntry, "kind" | "note">): string {
  if (entry.kind === "auto" && (entry.note ?? "").trim() === MERGE_NOTE) return MERGE_KIND;
  return entry.kind;
}

export function kindLabel(kind: string, t: TFunction): string {
  const key = KIND_KEYS[kind];
  if (key) return t(key);
  const words = kind.replace(/[-_]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : EMPTY;
}

export function kindTone(kind: string): BackupTone {
  if (kind === "manual") return "primary";
  if (kind === "pre-restore") return "warning";
  return "neutral";
}

export function listMeta(rows: readonly BackupEntry[], t: TFunction, lang?: Lang): string {
  const total = rows.reduce((sum, row) => sum + (row.size || 0), 0);
  return t("list.meta", {
    count: rows.length,
    n: formatNumber(rows.length, lang),
    size: formatBytes(total, lang),
  });
}

export function noteText(
  entry: BackupEntry,
  t: TFunction,
  mask: (text?: string) => string = (text) => text ?? "",
  lang?: Lang,
): string {
  const note = (entry.note ?? "").trim();
  if (!note) return EMPTY;
  if (entry.kind === "pre-restore") {
    if (note.startsWith(UPLOAD_PREFIX)) {
      return t("noteBeforeUpload", { name: mask(note.slice(UPLOAD_PREFIX.length)) });
    }
    if (note.startsWith(RESTORE_PREFIX)) {
      const id = note.slice(RESTORE_PREFIX.length);
      const at = backupIdTime(id);
      return at === null
        ? t("noteBeforeRestore", { id: mask(id) })
        : t("noteBeforeRestoreAt", { time: formatDateTime(at, lang) });
    }
  }
  if (backupKind(entry) === MERGE_KIND && note === MERGE_NOTE) return t("noteBeforeMerge");
  if (entry.kind === "manual" && MANUAL_NOTE.test(note)) return EMPTY;
  if (entry.kind === "scheduled") {
    const match = SCHEDULED_NOTE.exec(note);
    if (match) return t(CADENCE_NOTE[match[1] as BackupCadence]);
  }
  const serverNote = serverDataText(note, t);
  if (serverNote !== note) return serverNote;
  return mask(note) || EMPTY;
}

export function accountsCell(
  entry: BackupEntry,
  t: TFunction,
  lang?: Lang,
): { text: string; hint?: string } {
  if (entry.kind === "pre-restore" && typeof entry.restoredAccountCnt === "number") {
    const saved = entry.accountCnt ?? 0;
    return {
      text: t("restoredAccountCount", {
        count: entry.restoredAccountCnt,
        n: formatNumber(entry.restoredAccountCnt, lang),
      }),
      hint: t("preRestoreSavedHint", { count: saved, n: formatNumber(saved, lang) }),
    };
  }
  if (typeof entry.accountCnt !== "number") return { text: EMPTY };
  return { text: formatNumber(entry.accountCnt, lang) };
}

const NOT_A_BACKUP_CODES = new Set([
  "backup_invalid_json",
  "backup_unsupported_format",
  "backup_unsupported_version",
  "backup_schema_mismatch",
]);

export function isNotABackupError(error: unknown): boolean {
  const code = serverErrorCode(error);
  return code !== null && NOT_A_BACKUP_CODES.has(code);
}

const MARKER = "\u0000";

export function messageParts(
  t: TFunction,
  key: string,
  name: string,
  params: TParams = {},
): [string, string] {
  const [before = "", after = ""] = t(key, { ...params, [name]: MARKER }).split(MARKER);
  return [before, after];
}
