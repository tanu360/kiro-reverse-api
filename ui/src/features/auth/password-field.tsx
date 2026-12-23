import type { JSX, Ref } from "react";
import { PasswordInput } from "@/components/shared/password-input";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { useT } from "@/lib/i18n";

export function PasswordField({
  value,
  onChange,
  error,
  ref,
}: {
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
  ref?: Ref<HTMLInputElement>;
}): JSX.Element {
  const { t } = useT("auth");
  return (
    <Field className="w-full items-stretch" invalid={Boolean(error)}>
      <FieldLabel className="sr-only">{t("password")}</FieldLabel>
      <PasswordInput
        autoComplete="current-password"
        autoFocus
        invalid={Boolean(error)}
        lockIcon
        name="password"
        onChange={onChange}
        placeholder={t("passwordPlaceholder")}
        ref={ref}
        size="lg"
        value={value}
      />
      {error ? <FieldError match>{error}</FieldError> : null}
    </Field>
  );
}
