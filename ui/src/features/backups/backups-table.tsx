import {
  ArchiveIcon,
  CalendarClockIcon,
  Delete02Icon,
  Download01Icon,
  EllipsisVerticalIcon,
  GitMergeIcon,
  HandIcon,
  HistoryIcon,
  SaveIcon,
  Undo02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { type JSX, type ReactNode, useCallback, useMemo } from "react";
import { DataTable, type DataTableColumn } from "@/components/shared/data-table";
import { InfoHint } from "@/components/shared/info-hint";
import { ListCard } from "@/components/shared/list-card";
import { RelativeTime } from "@/components/shared/relative-time";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import type { BackupEntry } from "@/lib/api/types";
import { EMPTY, formatBytes, formatDateTime } from "@/lib/format";
import { fillNodes, type TFunction, useT } from "@/lib/i18n";
import { useMaskText } from "@/lib/privacy";
import { accountsCell, backupKind, kindLabel, kindTone, noteText } from "./backup-model";

export type BackupAction = "download" | "restore" | "delete";

export interface BackupRowActions {
  onDownload: (entry: BackupEntry) => void;
  onRestore: (entry: BackupEntry) => void;
  onDelete: (entry: BackupEntry) => void;
  busy: ReadonlyMap<string, BackupAction>;
}

export const ROW_FOCUS_ATTR = "data-row-focus";

function isoTime(unixSec: number): string {
  return new Date(unixSec * 1000).toISOString();
}

function TimeCell({ entry }: { entry: BackupEntry }): JSX.Element {
  const { lang } = useT("backups");
  return (
    <div className="flex flex-col gap-1">
      <time className="whitespace-nowrap" dateTime={isoTime(entry.createdAt)}>
        {formatDateTime(entry.createdAt, lang)}
      </time>
      <span className="text-meta text-muted-foreground">
        <RelativeTime value={entry.createdAt} />
      </span>
    </div>
  );
}

const KIND_ICONS: Record<string, IconSvgElement> = {
  manual: HandIcon,
  scheduled: CalendarClockIcon,
  auto: SaveIcon,
  "pre-restore": HistoryIcon,
  "pre-merge": GitMergeIcon,
};

function KindBadge({ kind, t }: { kind: string; t: TFunction }): JSX.Element {
  const tone = kindTone(kind);
  return (
    <Badge data-tone={tone} icon={KIND_ICONS[kind] ?? ArchiveIcon} iconStyle="line" tone={tone}>
      {kindLabel(kind, t)}
    </Badge>
  );
}

function AccountsCell({ entry, t }: { entry: BackupEntry; t: TFunction }): JSX.Element {
  const { lang } = useT();
  const { text, hint } = accountsCell(entry, t, lang);
  if (hint) return <InfoHint hint={hint}>{text}</InfoHint>;
  return <span className={text === EMPTY ? "text-muted-foreground" : undefined}>{text}</span>;
}

type Mask = (text?: string) => string;

function NoteCell({ entry, t, mask }: { entry: BackupEntry; t: TFunction; mask: Mask }): ReactNode {
  const { lang } = useT();
  const note = noteText(entry, t, mask, lang);
  return note === EMPTY ? <span className="text-muted-foreground">{EMPTY}</span> : note;
}

function RowMenu({
  entry,
  actions,
  label,
}: {
  entry: BackupEntry;
  actions: BackupRowActions;
  label: string;
}): JSX.Element {
  const { t } = useT("backups");
  const busy = actions.busy.has(entry.id);
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            aria-label={label}
            data-row-focus={entry.id}
            loading={busy}
            size="icon"
            variant="quiet"
          />
        }
      >
        <HugeiconsIcon icon={EllipsisVerticalIcon} aria-hidden="true" />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem
          disabled={busy}
          onClick={() => {
            actions.onDownload(entry);
          }}
        >
          <HugeiconsIcon icon={Download01Icon} aria-hidden="true" />
          {t("download")}
        </MenuItem>
        <MenuItem
          disabled={busy}
          onClick={() => {
            actions.onRestore(entry);
          }}
        >
          <HugeiconsIcon icon={Undo02Icon} aria-hidden="true" />
          {t("restore")}
        </MenuItem>
        <MenuSeparator />
        <MenuItem
          disabled={busy}
          onClick={() => {
            actions.onDelete(entry);
          }}
          variant="destructive"
        >
          <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
          {t("delete")}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function RowIconButton({
  label,
  description,
  hint,
  icon: Icon,
  running,
  blocked,
  destructive = false,
  focusId,
  onClick,
}: {
  label: string;
  description: string;
  hint?: string;
  icon: IconSvgElement;
  running: boolean;
  blocked: boolean;
  destructive?: boolean;
  focusId?: string;
  onClick: () => void;
}): JSX.Element {
  const { t } = useT("backups");
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            aria-description={description}
            aria-disabled={blocked || undefined}
            aria-label={label}
            data-row-focus={focusId}
            loading={running}
            onClick={() => {
              if (!blocked) onClick();
            }}
            size="icon"
            variant={destructive ? "quiet-destructive" : "quiet"}
          />
        }
      >
        <HugeiconsIcon icon={Icon} aria-hidden="true" />
      </TooltipTrigger>
      <TooltipPopup className="max-w-64">
        {hint
          ? fillNodes(t("actionHint"), {
              label: <span className="font-medium">{label}</span>,
              hint,
            })
          : label}
      </TooltipPopup>
    </Tooltip>
  );
}

function RowActions({
  entry,
  actions,
}: {
  entry: BackupEntry;
  actions: BackupRowActions;
}): JSX.Element {
  const { t, lang } = useT("backups");
  const running = actions.busy.get(entry.id);
  const blocked = running !== undefined;
  const time = formatDateTime(entry.createdAt, lang);
  return (
    <div className="flex items-center justify-end gap-0.5">
      <RowIconButton
        blocked={blocked}
        description={time}
        focusId={entry.id}
        hint={t("downloadHint")}
        icon={Download01Icon}
        label={t("download")}
        onClick={() => {
          actions.onDownload(entry);
        }}
        running={running === "download"}
      />
      <RowIconButton
        blocked={blocked}
        description={time}
        icon={Undo02Icon}
        label={t("restore")}
        onClick={() => {
          actions.onRestore(entry);
        }}
        running={running === "restore"}
      />
      <RowIconButton
        blocked={blocked}
        description={time}
        destructive
        icon={Delete02Icon}
        label={t("delete")}
        onClick={() => {
          actions.onDelete(entry);
        }}
        running={running === "delete"}
      />
    </div>
  );
}

function BackupCard({
  entry,
  actions,
}: {
  entry: BackupEntry;
  actions: BackupRowActions;
}): JSX.Element {
  const { t, lang } = useT("backups");
  const mask = useMaskText();
  const time = formatDateTime(entry.createdAt, lang);
  const note = noteText(entry, t, mask, lang);
  return (
    <ListCard
      action={<RowMenu actions={actions} entry={entry} label={t("rowActions", { time })} />}
      footer={
        <div className="flex items-baseline-last justify-between gap-3">
          <KindBadge kind={backupKind(entry)} t={t} />
          <span className="min-w-0 text-end text-meta text-muted-foreground">
            {fillNodes(t("common:text.labelValue"), {
              label: t("accountsInBackup"),
              value: <AccountsCell entry={entry} t={t} />,
            })}
          </span>
        </div>
      }
      meta={
        <span className="tabular-nums">
          <RelativeTime value={entry.createdAt} /> · {formatBytes(entry.size, lang)}
        </span>
      }
      title={<time dateTime={isoTime(entry.createdAt)}>{time}</time>}
      variant="row"
    >
      {note === EMPTY ? null : (
        <p className="wrap-break-word text-muted-foreground text-sm">{note}</p>
      )}
    </ListCard>
  );
}

function backupRowId(entry: BackupEntry): string {
  return entry.id;
}

export function BackupsTable({
  rows,
  loading,
  pageSize,
  emptyState,
  actions,
}: {
  rows: BackupEntry[];
  loading: boolean;
  pageSize?: number;
  emptyState: ReactNode;
  actions: BackupRowActions;
}): JSX.Element {
  const { t, lang } = useT("backups");
  const mask = useMaskText();

  const columns = useMemo<DataTableColumn<BackupEntry>[]>(
    () => [
      { id: "time", header: t("time"), cell: (entry) => <TimeCell entry={entry} /> },
      {
        id: "kind",
        header: t("kind"),
        cell: (entry) => <KindBadge kind={backupKind(entry)} t={t} />,
      },
      {
        id: "note",
        header: t("note"),
        className: "min-w-32 max-w-96 whitespace-normal wrap-break-word leading-5",
        cell: (entry) => <NoteCell entry={entry} mask={mask} t={t} />,
      },
      {
        id: "accounts",
        header: (
          <>
            <span className="@5xl/data-table:hidden">{t("accountsShort")}</span>
            <span className="hidden @5xl/data-table:inline">{t("accountsInBackup")}</span>
          </>
        ),
        align: "end",
        cell: (entry) => <AccountsCell entry={entry} t={t} />,
      },
      {
        id: "size",
        header: t("size"),
        align: "end",
        className: "hidden whitespace-nowrap text-muted-foreground @5xl/data-table:table-cell",
        headerClassName: "hidden @5xl/data-table:table-cell",
        cell: (entry) => formatBytes(entry.size, lang),
      },
      {
        id: "actions",
        header: <span className="sr-only">{t("common:table.actions")}</span>,
        align: "end",
        sticky: "end",
        className: "py-1",
        cell: (entry) => <RowActions actions={actions} entry={entry} />,
      },
    ],
    [t, lang, mask, actions],
  );
  const renderCard = useCallback(
    (entry: BackupEntry) => <BackupCard actions={actions} entry={entry} />,
    [actions],
  );

  return (
    <DataTable
      caption={t("list.caption")}
      cardLayout="divided"
      cardsBelow="3xl"
      columns={columns}
      data={rows}
      density="comfortable"
      emptyState={emptyState}
      getRowId={backupRowId}
      inset
      loading={loading}
      pageSize={pageSize}
      renderCard={renderCard}
    />
  );
}
