import { Fragment, type JSX, type ReactNode } from "react";
import { HighlightedCode } from "@/components/shared/code-block";
import { CopyButton } from "@/components/shared/copy-button";
import { OpenLinkButton } from "@/components/shared/open-link-button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import type { CodeLanguage } from "@/lib/highlight";
import { useT } from "@/lib/i18n";
import { cn, keyByText } from "@/lib/utils";

const NOWRAP_PIECE = 24;

// Chrome does not break after "/" under wrap-anywhere, so add <wbr>; copy keeps raw text.
function breakAtSlashes(value: string): ReactNode {
  const pieces = value.split(/(?<=\.)|(?<=\/)(?!\/)/);
  if (pieces.length === 1) return value;
  return keyByText(pieces, (piece) => piece).map(({ key, item: piece }, index) => (
    <Fragment key={key}>
      {piece.includes("-") && piece.length <= NOWRAP_PIECE ? (
        <span className="whitespace-nowrap">{piece}</span>
      ) : (
        piece
      )}
      {index < pieces.length - 1 ? <wbr /> : null}
    </Fragment>
  ));
}

function breakAtWords(value: string): ReactNode {
  return keyByText(value.split(" "), (word) => word).map(({ key, item: word }, index) => {
    const segments = word.split("/");
    return (
      <Fragment key={key}>
        {index > 0 ? " " : null}
        {keyByText(segments, (segment) => segment).map(({ key: segmentKey, item }, at) => (
          <Fragment key={segmentKey}>
            <span className="whitespace-nowrap">
              {item}
              {at < segments.length - 1 ? "/" : null}
            </span>
            {at < segments.length - 1 ? <wbr /> : null}
          </Fragment>
        ))}
      </Fragment>
    );
  });
}

const MULTILINE_GROUP = "min-h-8 sm:min-h-9 sm:pointer-coarse:min-h-10";
const MULTILINE_TEXT =
  "block min-w-0 flex-1 cursor-text select-all whitespace-normal ps-3 text-foreground text-meta leading-5 outline-none";

const OUTLINE_GROUP = "items-stretch border-input bg-transparent hover:bg-transparent";
const OUTLINE_ADDON = "gap-0 self-stretch pe-0";
const OUTLINE_CELL = "flex items-center self-stretch border-input border-s px-0.5";

const CODE_GROUP = "min-h-8 items-stretch sm:min-h-9 sm:pointer-coarse:min-h-10";
const CODE_TEXT =
  "scroll-fade-x block min-w-0 flex-1 cursor-text select-all self-center overflow-x-auto overscroll-x-contain text-clip whitespace-pre py-[7px] ps-3 pe-3 font-mono text-foreground text-meta leading-5 outline-none";
const CODE_CELL = "flex items-center self-stretch border-field-border border-s px-0.5";

export function CopyField({
  value,
  display,
  label,
  labelledBy,
  copyLabel,
  copiedMessage,
  multiline = false,
  language,
  openHref,
  openLabel,
  actions,
  id,
  variant = "field",
  className,
}: {
  value: string;
  display?: string;
  label?: string;
  labelledBy?: string;
  copyLabel?: string;
  copiedMessage?: string;
  multiline?: boolean;
  language?: CodeLanguage;
  openHref?: string;
  openLabel?: string;
  actions?: ReactNode;
  id?: string;
  variant?: "field" | "outline";
  className?: string;
}): JSX.Element {
  const { t } = useT();
  const shown = display ?? value;
  const words = multiline && shown.includes(" ");
  const outline = variant === "outline";
  const open =
    openHref && openLabel ? (
      <OpenLinkButton href={openHref} label={openLabel} size="icon-sm" variant="quiet" />
    ) : null;
  const copy = (
    <CopyButton
      copiedMessage={copiedMessage}
      label={copyLabel ?? t("actions.copy")}
      size="icon-sm"
      value={value}
      variant="quiet"
    />
  );
  if (language) {
    return (
      <InputGroup className={cn(CODE_GROUP, className)} data-slot="copy-field">
        <InputGroupText
          aria-label={labelledBy ? undefined : label}
          aria-labelledby={labelledBy}
          aria-readonly="true"
          className={CODE_TEXT}
          id={id}
          role="textbox"
          tabIndex={0}
        >
          <HighlightedCode code={shown} language={language} />
        </InputGroupText>
        <InputGroupAddon align="inline-end" className={OUTLINE_ADDON}>
          {open ? <span className={CODE_CELL}>{open}</span> : null}
          {actions ? <span className={CODE_CELL}>{actions}</span> : null}
          <span className={CODE_CELL}>{copy}</span>
        </InputGroupAddon>
      </InputGroup>
    );
  }
  return (
    <InputGroup
      className={cn(multiline && MULTILINE_GROUP, outline && OUTLINE_GROUP, className)}
      data-slot="copy-field"
    >
      {multiline ? (
        <InputGroupText
          aria-label={labelledBy ? undefined : label}
          aria-labelledby={labelledBy}
          aria-multiline="true"
          aria-readonly="true"
          className={cn(
            MULTILINE_TEXT,
            outline ? "py-[7px] pe-3" : "py-1 font-mono",
            words
              ? "overflow-x-auto"
              : shown.includes("/")
                ? "wrap-anywhere text-balance"
                : "break-all",
          )}
          id={id}
          role="textbox"
          tabIndex={0}
        >
          {words ? breakAtWords(shown) : breakAtSlashes(shown)}
        </InputGroupText>
      ) : (
        <InputGroupInput
          aria-label={label}
          className="font-mono sm:text-meta"
          id={id}
          onFocus={(event) => {
            event.currentTarget.select();
          }}
          readOnly
          spellCheck={false}
          value={shown}
        />
      )}
      {outline ? (
        <InputGroupAddon align="inline-end" className={OUTLINE_ADDON}>
          {open ? <span className={OUTLINE_CELL}>{open}</span> : null}
          {actions ? <span className={OUTLINE_CELL}>{actions}</span> : null}
          <span className={OUTLINE_CELL}>{copy}</span>
        </InputGroupAddon>
      ) : (
        <InputGroupAddon align="inline-end" className="gap-0.5">
          {open}
          {actions}
          {copy}
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}
