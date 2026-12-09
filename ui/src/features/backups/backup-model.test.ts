import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/errors";
import type { BackupEntry } from "@/lib/api/types";
import { formatBytes, formatDateTime } from "@/lib/format";
import { type Lang, type TParams, translate } from "@/lib/i18n";
import {
  accountsCell,
  backupKind,
  clampKeep,
  isNotABackupError,
  keepMax,
  kindLabel,
  kindTone,
  listMeta,
  manualNote,
  messageParts,
  noteText,
  scheduleDirty,
  scheduleForm,
} from "./backup-model";

const tFor = (lang: Lang) => (key: string, params?: TParams) =>
  translate(lang, "backups", key, params);
const t = tFor("en");

function entry(fields: Partial<BackupEntry>): BackupEntry {
  return {
    id: "20261103-101500-123456789-ab12cd34",
    createdAt: 1_793_700_900,
    kind: "manual",
    file: "x.json",
    size: 1000,
    sha256: "0".repeat(64),
    ...fields,
  };
}

describe("manualNote", () => {
  it("formats local time zero-padded", () => {
    expect(manualNote(new Date(2026, 10, 3, 9, 5, 7))).toBe("manual backup 2026-11-03 09:05:07");
  });
});

describe("noteText", () => {
  it("describes a rollback point taken before an upload", () => {
    expect(noteText(entry({ kind: "pre-restore", note: "upload kiro-backup-x.json" }), t)).toBe(
      "Before restoring kiro-backup-x.json",
    );
  });

  it("describes a rollback point taken before a restore by the restored backup's time", () => {
    // A server id starts with its UTC time; the note names that time instead of the long id.
    const id = "20261115-131200-123456789-abcd1234";
    const at = Date.UTC(2026, 10, 15, 13, 12, 0) / 1000;
    expect(
      noteText(
        entry({ kind: "pre-restore", note: `auto before restore ${id}` }),
        t,
        undefined,
        "en",
      ),
    ).toBe(`Before restoring the backup from ${formatDateTime(at, "en")}`);
    // An id without that time keeps the id.
    expect(noteText(entry({ kind: "pre-restore", note: "auto before restore abc-123" }), t)).toBe(
      "Before restoring backup abc-123",
    );
  });

  it("keeps the id of a restored backup whose id holds an impossible date or time", () => {
    // Date.UTC would read these as real times in the next month, day or hour.
    for (const id of [
      "20261315-131200-123456789-abcd1234",
      "20260231-131200-123456789-abcd1234",
      "20261115-251200-123456789-abcd1234",
      "20261115-136000-123456789-abcd1234",
    ]) {
      expect(noteText(entry({ kind: "pre-restore", note: `auto before restore ${id}` }), t)).toBe(
        `Before restoring backup ${id}`,
      );
    }
  });

  it("describes the backup a duplicate merge saves first", () => {
    const merge = entry({ kind: "auto", note: "before merging duplicate accounts" });
    expect(noteText(merge, t)).toBe("Duplicate accounts");
    expect(noteText(merge, tFor("zh"))).toBe("重复账号");
    // The server now saves it with its own kind; the note reads the same.
    const current = entry({ kind: "pre-merge", note: "before merging duplicate accounts" });
    expect(noteText(current, t)).toBe("Duplicate accounts");
    expect(noteText(current, tFor("vi"))).not.toBe("before merging duplicate accounts");
  });

  it("labels the server note of a scheduled backup", () => {
    // How often it runs, without repeating the Kind beside it.
    expect(noteText(entry({ kind: "scheduled", note: "auto-daily" }), t)).toBe("Every day");
    expect(noteText(entry({ kind: "scheduled", note: "auto-weekly" }), tFor("zh"))).toBe("每周");
  });

  it("shows a plain note through the mask", () => {
    const mask = (text?: string) => (text ?? "").replace("ann@example.com", "an***@ex***.com");
    expect(noteText(entry({ note: "before moving ann@example.com" }), t, mask)).toBe(
      "before moving an***@ex***.com",
    );
    expect(noteText(entry({ kind: "scheduled", note: "auto-monthly" }), t)).toBe("auto-monthly");
  });

  it("masks the file name inside a rollback-point note", () => {
    const mask = (text?: string) => (text ?? "").replace("ann@example.com", "an***");
    expect(
      noteText(entry({ kind: "pre-restore", note: "upload ann@example.com.json" }), t, mask),
    ).toBe("Before restoring an***.json");
  });

  it("shows an em dash for an empty note", () => {
    expect(noteText(entry({ kind: "manual", note: "manual backup 2026-11-03 09:05:07" }), t)).toBe(
      "—",
    );
    // A note someone wrote stays, even on a manual backup.
    expect(noteText(entry({ kind: "manual", note: "manual backup before upgrade" }), t)).toBe(
      "manual backup before upgrade",
    );
    expect(noteText(entry({ note: undefined }), t)).toBe("—");
    expect(noteText(entry({ note: "   " }), t)).toBe("—");
  });
});

describe("kindLabel and kindTone", () => {
  it("labels every server kind", () => {
    expect(kindLabel("manual", t)).toBe("Manual");
    expect(kindLabel("scheduled", t)).toBe("Scheduled");
    expect(kindLabel("auto", t)).toBe("Before save");
    expect(kindLabel("pre-restore", t)).toBe("Rollback point");
  });

  it("gives the backup a duplicate merge saves first its own kind, old rows too", () => {
    const merge = entry({ kind: "auto", note: "before merging duplicate accounts" });
    expect(backupKind(merge)).toBe("pre-merge");
    // The server now saves it with that kind.
    const current = entry({ kind: "pre-merge", note: "before merging duplicate accounts" });
    expect(backupKind(current)).toBe("pre-merge");
    expect(kindLabel(backupKind(current), t)).toBe("Before merge");
    expect(kindLabel(backupKind(merge), t)).toBe("Before merge");
    expect(kindLabel(backupKind(merge), tFor("zh"))).toBe("合并前");
    expect(kindTone(backupKind(merge))).toBe("neutral");
    // Any other automatic backup, and a manual one with that note, keep the server's kind.
    expect(backupKind(entry({ kind: "auto", note: "" }))).toBe("auto");
    expect(backupKind(entry({ kind: "auto" }))).toBe("auto");
    expect(backupKind(entry({ kind: "manual", note: "before merging duplicate accounts" }))).toBe(
      "manual",
    );
  });

  it("shows an unknown kind in words, and an em dash when empty", () => {
    expect(kindLabel("nightly-import", t)).toBe("Nightly import");
    expect(kindLabel("legacy_import", t)).toBe("Legacy import");
    expect(kindLabel("", t)).toBe("—");
  });

  it("marks manual backups, warns on rollback points and keeps the rest neutral", () => {
    expect(kindTone("manual")).toBe("primary");
    expect(kindTone("pre-restore")).toBe("warning");
    for (const kind of ["scheduled", "auto", "nightly-import"]) {
      expect(kindTone(kind)).toBe("neutral");
    }
  });
});

describe("accountsCell", () => {
  it("shows restored accounts with the saved count as hint on a rollback point", () => {
    expect(
      accountsCell(entry({ kind: "pre-restore", accountCnt: 7, restoredAccountCnt: 6 }), t),
    ).toEqual({
      text: "6 restored",
      hint: "Rollback point saved 7 accounts before the restore.",
    });
    expect(
      accountsCell(entry({ kind: "pre-restore", accountCnt: 1, restoredAccountCnt: 0 }), t).hint,
    ).toBe("Rollback point saved 1 account before the restore.");
  });

  it("shows the account count otherwise, grouped, and a dash when omitted", () => {
    expect(accountsCell(entry({ accountCnt: 8 }), t)).toEqual({ text: "8" });
    expect(accountsCell(entry({ accountCnt: 9400 }), t, "en")).toEqual({ text: "9,400" });
    expect(accountsCell(entry({ accountCnt: 9400 }), t, "pt-BR")).toEqual({ text: "9.400" });
    expect(accountsCell(entry({ accountCnt: 0 }), t)).toEqual({ text: "0" });
    expect(accountsCell(entry({ accountCnt: undefined }), t)).toEqual({ text: "—" });
    expect(accountsCell(entry({ kind: "pre-restore", accountCnt: 3 }), t)).toEqual({ text: "3" });
  });

  it("groups the restored and saved counts of a rollback point", () => {
    expect(
      accountsCell(
        entry({ kind: "pre-restore", accountCnt: 9400, restoredAccountCnt: 1200 }),
        t,
        "en",
      ),
    ).toEqual({
      text: "1,200 restored",
      hint: "Rollback point saved 9,400 accounts before the restore.",
    });
  });
});

describe("clampKeep", () => {
  it("clamps to 1..200 and keeps the stored value for anything not a number", () => {
    expect(clampKeep(0)).toBe(1);
    expect(clampKeep(500)).toBe(200);
    expect(clampKeep(Number.NaN)).toBe(50);
    expect(clampKeep(Number.NaN, 14)).toBe(14);
    expect(clampKeep(14)).toBe(14);
    expect(clampKeep(7.6)).toBe(8);
  });

  it("sends a stored legacy keep above 200 back unchanged, and clamps any other", () => {
    expect(clampKeep(300, 300)).toBe(300);
    expect(clampKeep(299, 300)).toBe(200);
    expect(clampKeep(500, 300)).toBe(200);
  });
});

describe("keepMax", () => {
  it("is 200, or a larger stored keep", () => {
    expect(keepMax(50)).toBe(200);
    expect(keepMax(300)).toBe(300);
  });
});

describe("scheduleForm", () => {
  it("reads an unset keep as the server's 50", () => {
    expect(scheduleForm({})).toEqual({ enabled: false, cadence: "daily", keep: 50 });
    expect(scheduleForm({ enabled: true, cadence: "weekly", keep: 5, lastRun: 1 })).toEqual({
      enabled: true,
      cadence: "weekly",
      keep: 5,
    });
  });

  it("shows the server's keep as is, a legacy value above 200 included", () => {
    expect(scheduleForm({ keep: 300 }).keep).toBe(300);
  });
});

describe("messageParts", () => {
  it("splits a message around one placeholder, keeping its spacing", () => {
    expect(messageParts(t, "lastRun", "time")).toEqual(["Last run ", ""]);
    expect(messageParts(t, "nextRun", "time")).toEqual(["Next run ", ""]);
    expect(messageParts(tFor("zh"), "lastRun", "time")).toEqual(["上次运行：", ""]);
    expect(messageParts(t, "confirmRestore", "time")).toEqual(["Restore the backup from ", "?"]);
  });
});

describe("listMeta", () => {
  it("counts the backups and adds up their size", () => {
    const rows = [entry({ size: 1024 }), entry({ size: 1024 })];
    expect(listMeta(rows, t, "en")).toBe(`2 backups · ${formatBytes(2048, "en")}`);
    expect(listMeta([entry({ size: 512 })], t, "en")).toBe(`1 backup · ${formatBytes(512, "en")}`);
    expect(listMeta([], t, "en")).toBe(`0 backups · ${formatBytes(0, "en")}`);
  });
});

describe("isNotABackupError", () => {
  it("matches the server's parse and format codes for an uploaded file", () => {
    for (const code of [
      "backup_invalid_json",
      "backup_unsupported_format",
      "backup_unsupported_version",
      "backup_schema_mismatch",
    ]) {
      expect(
        isNotABackupError(
          new ApiError({
            status: 400,
            serverMessage: "arbitrary reworded text",
            body: { code, error: "arbitrary reworded text" },
          }),
        ),
      ).toBe(true);
    }
  });

  it("leaves other codes, uncoded errors, and non-ApiErrors alone", () => {
    expect(
      isNotABackupError(
        new ApiError({
          status: 500,
          serverMessage: "pre-restore snapshot failed: disk full",
          body: { code: "backup_upload_failed", error: "pre-restore snapshot failed: disk full" },
        }),
      ),
    ).toBe(false);
    expect(
      isNotABackupError(
        new ApiError({
          status: 404,
          serverMessage: "backup not found: abc",
          body: { code: "backup_not_found", error: "backup not found: abc" },
        }),
      ),
    ).toBe(false);
    expect(isNotABackupError(new ApiError({ status: 400, serverMessage: "bad request" }))).toBe(
      false,
    );
    expect(isNotABackupError(new Error("backup_invalid_json"))).toBe(false);
  });
});

describe("scheduleDirty", () => {
  const initial = { enabled: true, cadence: "daily" as const, keep: 14 };

  it("is clean when nothing would change", () => {
    expect(scheduleDirty(initial, { ...initial })).toBe(false);
    // 14.2 is saved as 14.
    expect(scheduleDirty(initial, { ...initial, keep: 14.2 })).toBe(false);
  });

  it("is dirty for any change, and for an emptied keep field", () => {
    expect(scheduleDirty(initial, { ...initial, enabled: false })).toBe(true);
    expect(scheduleDirty(initial, { ...initial, cadence: "weekly" })).toBe(true);
    expect(scheduleDirty(initial, { ...initial, keep: 15 })).toBe(true);
    expect(scheduleDirty(initial, { ...initial, keep: null })).toBe(true);
  });

  it("keeps a legacy keep above 200 clean while it is unchanged", () => {
    const legacy = { ...initial, keep: 300 };
    expect(scheduleDirty(legacy, { ...legacy })).toBe(false);
    expect(scheduleDirty(legacy, { ...legacy, keep: 299 })).toBe(true);
  });
});
