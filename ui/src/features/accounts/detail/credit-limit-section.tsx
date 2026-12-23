import { type JSX, useState } from "react";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "@/components/ui/number-field";
import type { Account } from "@/lib/api/types";
import { useT } from "@/lib/i18n";
import { formatCreditAmount } from "../account-model";
import { EditableFieldRow, useSaveAccountField } from "./detail-section";

const CREDIT_FORMAT: Intl.NumberFormatOptions = { maximumFractionDigits: 2 };

export function CreditLimitRow({ account }: { account: Account }): JSX.Element {
  const { t, lang } = useT("accounts");
  const save = useSaveAccountField(account.id);
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState<number | null>(account.creditLimit || null);

  return (
    <EditableFieldRow
      onEdit={() => {
        setLimit(account.creditLimit || null);
        setOpen(true);
      }}
      onOpenChange={setOpen}
      onSubmit={() => {
        save.mutate(
          { creditLimit: Math.max(limit ?? 0, 0) },
          {
            onSuccess: () => {
              setOpen(false);
            },
          },
        );
      }}
      open={open}
      save={save}
      title={t("detail.creditLimit")}
      value={
        account.creditLimit > 0
          ? formatCreditAmount(account.creditLimit, lang)
          : t("detail.creditLimitNone")
      }
    >
      <Field>
        <FieldLabel className="sr-only">{t("detail.creditLimit")}</FieldLabel>
        <NumberField
          className="w-full sm:w-36"
          format={CREDIT_FORMAT}
          min={0}
          onValueChange={(value) => {
            setLimit(value);
          }}
          step={1}
          value={limit}
        >
          <NumberFieldGroup>
            <NumberFieldDecrement />
            <NumberFieldInput aria-label={t("detail.creditLimit")} />
            <NumberFieldIncrement />
          </NumberFieldGroup>
        </NumberField>
        <FieldDescription>{t("detail.creditLimitHint")}</FieldDescription>
      </Field>
    </EditableFieldRow>
  );
}
