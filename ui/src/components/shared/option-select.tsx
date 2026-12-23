import type { JSX, ReactNode, Ref } from "react";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export interface SelectOption<T extends string | number> {
  value: T;
  label: string;
  /** Shown instead of `label` on phones. */
  shortLabel?: string;
  icon?: ReactNode;
  badge?: ReactNode;
}

/** A plain string where it can be: SelectItem scrolls a bare text child that does not fit. */
function optionLabel({ label, shortLabel }: { label: string; shortLabel?: string }): ReactNode {
  if (!shortLabel) return label;
  return (
    <>
      <span className="sm:hidden">{shortLabel}</span>
      <span className="max-sm:hidden">{label}</span>
    </>
  );
}

/** The space keeps the badge a word of its own in the option's accessible name. */
function optionBadge(badge: ReactNode): ReactNode {
  return badge ? <> {badge}</> : null;
}

export function OptionSelect<T extends string | number>({
  options,
  value,
  onChange,
  disabled,
  alignItemWithTrigger,
  triggerRef,
  ...trigger
}: {
  options: readonly SelectOption<T>[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  alignItemWithTrigger?: boolean;
  triggerRef?: Ref<HTMLButtonElement>;
  id?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
}): JSX.Element {
  const selected = options.find((option) => option.value === value);
  return (
    <Select
      disabled={disabled}
      items={options}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
      value={value}
    >
      <SelectTrigger ref={triggerRef} {...trigger}>
        <SelectValue className="flex min-w-0 items-center gap-2">
          {selected ? (
            <>
              {selected.icon}
              <span className="truncate">{optionLabel(selected)}</span>
              {optionBadge(selected.badge)}
            </>
          ) : null}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup alignItemWithTrigger={alignItemWithTrigger}>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.icon}
            {optionLabel(option)}
            {optionBadge(option.badge)}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}
