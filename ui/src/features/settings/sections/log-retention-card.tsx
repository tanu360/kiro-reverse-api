import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, type JSX, type ReactNode, useId, useState } from "react";
import { RelativeTime } from "@/components/shared/relative-time";
import { SettingsRow } from "@/components/shared/settings-rows";
import { Badge } from "@/components/ui/badge";
import { Field, FieldError } from "@/components/ui/field";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "@/components/ui/number-field";
import {
  type LogRetention,
  type LogRetentionUpdate,
  logRetentionQuery,
  updateLogRetention,
} from "@/lib/api/log-retention";
import { queryKeys } from "@/lib/api/query-keys";
import { formatNumber } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { useDraft } from "../lib/dirty";
import { SECTION_ID } from "./sections";
import {
  fillNodes,
  Hint,
  SaveFooter,
  SectionQuery,
  SettingsSection,
  useSectionSave,
} from "./settings-section";

export function LogRetentionCard(): JSX.Element {
  const { t } = useT("settings");
  const query = useQuery(logRetentionQuery());
  return (
    <SectionQuery id={SECTION_ID.logRetention} query={query} title={t("logRetention")}>
      {(retention) => <LogRetentionForm retention={retention} />}
    </SectionQuery>
  );
}

interface AriaProps {
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
}

function DaysField({
  id,
  max,
  value,
  onValueChange,
  ...aria
}: AriaProps & {
  id: string;
  max: number;
  value: number | null;
  onValueChange: (value: number | null) => void;
}): JSX.Element {
  return (
    <NumberField
      allowOutOfRange
      id={id}
      max={max}
      min={0}
      onValueChange={onValueChange}
      step={1}
      value={value}
    >
      <NumberFieldGroup>
        <NumberFieldDecrement />
        <NumberFieldInput {...aria} />
        <NumberFieldIncrement />
      </NumberFieldGroup>
    </NumberField>
  );
}

function serverDraft(retention: LogRetention): { days: number | null } {
  return { days: retention.days };
}

function LogRetentionForm({ retention }: { retention: LogRetention }): JSX.Element {
  const { t } = useT("settings");
  const queryClient = useQueryClient();
  const daysId = useId();
  const draft = useDraft(serverDraft(retention));
  const [daysInvalid, setDaysInvalid] = useState(false);
  const { save, feedback } = useSectionSave(
    (body: LogRetentionUpdate) => updateLogRetention(body),
    {
      onSaved: ({ days }) => {
        draft.commit({ days });
        queryClient.setQueryData<LogRetention>(queryKeys.settings.logRetention(), (old) =>
          old ? { ...old, days } : old,
        );
        void queryClient.invalidateQueries({ queryKey: queryKeys.settings.logRetention() });
      },
    },
  );

  const onSubmit = () => {
    const { days } = draft.value;
    if (days === null || !Number.isInteger(days) || days < 0 || days > retention.maxDays) {
      setDaysInvalid(true);
      return;
    }
    save({ days });
  };

  return (
    <SettingsSection
      footer={
        <SaveFooter
          dirty={draft.dirty}
          onReload={() => {
            setDaysInvalid(false);
            draft.reload();
          }}
          feedback={feedback}
          serverChanged={draft.serverChanged}
        />
      }
      id={SECTION_ID.logRetention}
      onSubmit={onSubmit}
      title={t("logRetention")}
    >
      <Field className="items-stretch" invalid={daysInvalid}>
        <SettingsRow
          control={
            <DaysField
              id={daysId}
              max={retention.maxDays}
              onValueChange={(days) => {
                setDaysInvalid(false);
                draft.set((prev) => ({ ...prev, days }));
              }}
              value={draft.value.days}
            />
          }
          controlWidth="number"
          description={
            <Hint more={t("logRetentionMore")}>
              {t("logRetentionDaysHint", { max: retention.maxDays })}
            </Hint>
          }
          htmlFor={daysId}
          status={
            draft.value.days === 0 ? (
              <Badge size="sm" tone="neutral">
                {t("logRetentionForever")}
              </Badge>
            ) : null
          }
          title={t("logRetentionDays")}
        >
          {daysInvalid ? (
            <FieldError match>
              {t("logRetentionDaysInvalid", { max: retention.maxDays })}
            </FieldError>
          ) : null}
        </SettingsRow>
      </Field>
      <SettingsRow
        description={<LogStatus retention={retention} />}
        title={t("logRetentionStatus")}
      />
    </SettingsSection>
  );
}

function LogStatus({ retention }: { retention: LogRetention }): JSX.Element {
  const { t, lang } = useT("settings");
  const removed = retention.lastPrunedRequests + retention.lastPrunedErrors;
  const parts: { key: string; node: ReactNode }[] = [];
  if (retention.lastRunAt) {
    parts.push({
      key: "last-run",
      node: fillNodes(t("logRetentionLastRun"), {
        time: <RelativeTime value={retention.lastRunAt} />,
      }),
    });
    parts.push({
      key: "removed",
      node: t("logRetentionRemoved", { count: removed, n: formatNumber(removed, lang) }),
    });
  } else {
    parts.push({ key: "never", node: t("logRetentionNeverRun") });
  }
  if (retention.oldestRequestTs) {
    parts.push({
      key: "oldest",
      node: fillNodes(t("logRetentionOldest"), {
        time: <RelativeTime value={retention.oldestRequestTs} />,
      }),
    });
  }
  if (retention.archivedRequests) {
    parts.push({
      key: "archived",
      node: t("logRetentionArchived", {
        count: retention.archivedRequests,
        n: formatNumber(retention.archivedRequests, lang),
      }),
    });
  }
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={part.key}>
          {i > 0 ? " · " : null}
          {part.node}
        </Fragment>
      ))}
    </>
  );
}
