import { DiceFaces05Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation } from "@tanstack/react-query";
import { type JSX, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { generateMachineId } from "@/lib/api/system";
import type { Account } from "@/lib/api/types";
import { useT } from "@/lib/i18n";
import { hexChars } from "@/lib/input-filters";
import { isValidMachineId } from "../account-model";
import { EditableFieldRow, useSaveAccountField } from "./detail-section";

export function MachineIdRow({ account }: { account: Account }): JSX.Element {
  const { t } = useT("accounts");
  const save = useSaveAccountField(account.id);
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(account.machineId);
  const [error, setError] = useState<string | null>(null);

  const generate = useMutation({
    mutationFn: generateMachineId,
    onSuccess: (result) => {
      setValue(result.machineId);
      setError(null);
    },
  });

  const onChange = (next: string) => {
    setValue(next);
    if (error) setError(null);
  };

  const onSubmit = () => {
    const machineId = value.trim();
    if (!isValidMachineId(machineId)) {
      setError(t("detail.machineIdError"));
      return;
    }
    setError(null);
    save.mutate(
      { machineId },
      {
        onSuccess: () => {
          setOpen(false);
        },
      },
    );
  };

  return (
    <EditableFieldRow
      extraError={generate.error}
      onEdit={() => {
        setValue(account.machineId);
        setError(null);
        generate.reset();
        setOpen(true);
      }}
      onOpenChange={(next) => {
        if (!next) generate.reset();
        setOpen(next);
      }}
      onSubmit={onSubmit}
      open={open}
      save={save}
      title={t("detail.machineId")}
      value={account.machineId}
      wide
    >
      <Field invalid={error !== null}>
        <FieldLabel className="sr-only">{t("detail.machineId")}</FieldLabel>
        <InputGroup>
          <InputGroupInput
            maxLength={36}
            autoComplete="off"
            onChange={(event) => {
              onChange(hexChars(event.target.value));
            }}
            placeholder={t("detail.machineIdPlaceholder")}
            spellCheck={false}
            value={value}
          />
          <InputGroupAddon align="inline-end">
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    aria-label={t("detail.generateRandom")}
                    loading={generate.isPending}
                    onClick={() => {
                      generate.mutate();
                    }}
                    size="icon-sm"
                    variant="quiet"
                  />
                }
              >
                <HugeiconsIcon icon={DiceFaces05Icon} aria-hidden="true" />
              </TooltipTrigger>
              <TooltipPopup>{t("detail.generateRandom")}</TooltipPopup>
            </Tooltip>
          </InputGroupAddon>
        </InputGroup>
        {error ? <FieldError match>{error}</FieldError> : null}
      </Field>
    </EditableFieldRow>
  );
}
