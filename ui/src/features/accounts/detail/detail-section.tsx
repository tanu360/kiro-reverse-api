import { useMutation } from "@tanstack/react-query";
import type { JSX, ReactNode } from "react";
import { ActionError } from "@/components/shared/action-error";
import { InlineEditRow } from "@/components/shared/property-list";
import { announce } from "@/lib/announce";
import { updateAccount } from "@/lib/api/accounts";
import type { UpdateAccountRequest } from "@/lib/api/types";
import { useT } from "@/lib/i18n";
import { useInvalidateAccounts } from "../use-account-actions";

export function useSaveAccountField(accountId: string) {
  const { t } = useT("accounts");
  const invalidate = useInvalidateAccounts();
  return useMutation({
    mutationFn: (patch: UpdateAccountRequest) => updateAccount(accountId, patch),
    onSuccess: () => {
      announce(t("detail.saved"));
      return invalidate();
    },
  });
}

interface FieldSave {
  isPending: boolean;
  error: Error | null;
  reset: () => void;
}

export function EditableFieldRow({
  title,
  value,
  multiline = false,
  wide = false,
  open,
  onEdit,
  onOpenChange,
  onSubmit,
  save,
  extraError,
  children,
}: {
  title: string;
  value: ReactNode;
  multiline?: boolean;
  wide?: boolean;
  open: boolean;
  onEdit: () => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  save: FieldSave;
  extraError?: unknown;
  children: ReactNode;
}): JSX.Element {
  const failure = save.error ?? extraError ?? null;
  return (
    <InlineEditRow
      editing={open}
      label={title}
      multiline={multiline}
      notice={failure ? <ActionError error={failure} /> : null}
      onCancel={() => {
        save.reset();
        onOpenChange(false);
      }}
      onEdit={() => {
        save.reset();
        onEdit();
      }}
      onSubmit={onSubmit}
      saving={save.isPending}
      value={value}
      wide={wide}
    >
      {children}
    </InlineEditRow>
  );
}
