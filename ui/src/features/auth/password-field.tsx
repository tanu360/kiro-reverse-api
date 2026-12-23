import type { JSX, RefObject } from "react";
import { PasswordInput } from "@/components/shared/password-input";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { useFocusOnMount } from "@/hooks/use-focus-on-mount";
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
  ref: RefObject<HTMLInputElement | null>;
}): JSX.Element {
  const { t } = useT("auth");
  useFocusOnMount(ref);
  return (
    <Field className="w-full items-stretch" invalid={Boolean(error)}>
      <FieldLabel className="sr-only">{t("password")}</FieldLabel>
      <PasswordInput
        autoComplete="current-password"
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
