import { EyeIcon, EyeOffIcon, SquareLock02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type JSX, useState } from "react";
import { AnimatedIcon } from "@/components/shared/animated-icon";
import { Button } from "@/components/ui/button";
import type { InputProps } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { useT } from "@/lib/i18n";

type PasswordInputProps = Omit<
  InputProps,
  "size" | "type" | "value" | "onChange" | "className" | "unstyled" | "nativeInput"
> & {
  value: string;
  onChange: (value: string) => void;
  size?: "default" | "lg";
  lockIcon?: boolean;
  invalid?: boolean;
  describedBy?: string;
  showLabel?: string;
  hideLabel?: string;
  className?: string;
};

// No aria-pressed: the label already flips, both together read as opposite states.
export function PasswordInput({
  value,
  onChange,
  size = "default",
  lockIcon = false,
  invalid,
  describedBy,
  showLabel,
  hideLabel,
  className,
  ...inputProps
}: PasswordInputProps): JSX.Element {
  const { t } = useT();
  const [visible, setVisible] = useState(false);
  const label = visible
    ? (hideLabel ?? t("form.hidePassword"))
    : (showLabel ?? t("form.showPassword"));
  const ToggleIcon = visible ? EyeOffIcon : EyeIcon;
  return (
    <InputGroup className={className}>
      {lockIcon ? (
        <InputGroupAddon>
          <HugeiconsIcon icon={SquareLock02Icon} aria-hidden="true" />
        </InputGroupAddon>
      ) : null}
      <InputGroupInput
        aria-describedby={describedBy}
        aria-invalid={invalid ? true : undefined}
        spellCheck={false}
        {...inputProps}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        size={size}
        type={visible ? "text" : "password"}
        value={value}
      />
      <InputGroupAddon align="inline-end">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                aria-label={label}
                className={size === "lg" ? "max-sm:me-0.5" : undefined}
                onClick={() => {
                  setVisible((shown) => !shown);
                }}
                size="icon-sm"
                variant="quiet"
              />
            }
          >
            <AnimatedIcon icon={ToggleIcon} aria-hidden="true" />
          </TooltipTrigger>
          <TooltipPopup>{label}</TooltipPopup>
        </Tooltip>
      </InputGroupAddon>
    </InputGroup>
  );
}
