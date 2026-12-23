import { ChevronDownIcon, LanguagesIcon } from "@hugeicons/core-free-icons";
import type { JSX } from "react";
import { AnimatedIcon } from "@/components/shared/animated-icon";
import { FlagIcon } from "@/components/shared/flag-icon";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "@/components/ui/menu";
import { Select, SelectItem, SelectPopup, SelectPrimitive } from "@/components/ui/select";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import { LANGUAGES, type SupportedLang, useLanguage, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export const LANGUAGE_NAMES: Record<SupportedLang, string> = Object.fromEntries(
  LANGUAGES.map((option) => [option.code, option.nativeLabel]),
) as Record<SupportedLang, string>;

export function LanguageSwitch({
  variant = "icon",
  className,
}: {
  variant?: "icon" | "flag";
  className?: string;
}): JSX.Element {
  const { t } = useT();
  const { lang, setLang } = useLanguage();
  if (variant === "flag") return <LanguageSelect className={className} />;

  const label = t("shell.language");

  return (
    <Menu>
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <Button aria-label={label} className={className} size="icon" variant="quiet" />
              }
            />
          }
        >
          <AnimatedIcon icon={LanguagesIcon} aria-hidden="true" />
        </TooltipTrigger>
        <TooltipPopup>{label}</TooltipPopup>
      </Tooltip>
      <MenuPopup align="end">
        <MenuGroup>
          <MenuGroupLabel>{label}</MenuGroupLabel>
          <MenuRadioGroup
            onValueChange={(value) => {
              setLang(value as SupportedLang);
            }}
            value={lang}
          >
            {LANGUAGES.map((option) => (
              <MenuRadioItem key={option.code} lang={option.code} value={option.code}>
                <FlagIcon code={option.code} />
                {option.nativeLabel}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}

function LanguageSelect({ className }: { className?: string }): JSX.Element {
  const { t } = useT();
  const { lang, setLang } = useLanguage();
  const current = LANGUAGES.find((option) => option.code === lang) ?? LANGUAGES[0];
  const triggerLabel = t("shell.languageCurrent", { name: current.nativeLabel });

  return (
    <Select
      onValueChange={(value) => {
        if (value) setLang(value);
      }}
      value={current.code}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <SelectPrimitive.Trigger
              aria-label={triggerLabel}
              className={cn(
                "inline-flex h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-muted-foreground text-sm transition-colors hover:text-foreground focus-outline data-popup-open:text-foreground sm:h-9 sm:pointer-coarse:h-10",
                className,
              )}
            />
          }
        >
          <SelectPrimitive.Value className="flex items-center gap-2.5">
            {(value: SupportedLang) => (
              <>
                <FlagIcon code={value} />
                {LANGUAGE_NAMES[value]}
              </>
            )}
          </SelectPrimitive.Value>
          <SelectPrimitive.Icon className="flex">
            <AnimatedIcon icon={ChevronDownIcon} aria-hidden="true" className="-me-0.5 size-4" />
          </SelectPrimitive.Icon>
        </TooltipTrigger>
        <TooltipPopup>{triggerLabel}</TooltipPopup>
      </Tooltip>
      <SelectPopup fit="content">
        {LANGUAGES.map((option) => (
          <SelectItem key={option.code} lang={option.code} value={option.code}>
            <FlagIcon code={option.code} />
            {option.nativeLabel}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}
