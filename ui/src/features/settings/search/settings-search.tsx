import { Search01Icon, XIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type JSX, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import {
  Autocomplete,
  AutocompleteCollection,
  AutocompleteEmpty,
  AutocompleteFooter,
  AutocompleteGroup,
  AutocompleteGroupLabel,
  AutocompleteInput,
  AutocompleteInputGroup,
  AutocompleteItem,
  AutocompleteItemIcon,
  AutocompleteItemText,
  AutocompleteList,
  AutocompleteMatch,
  AutocompletePopup,
  AutocompleteStatus,
} from "@/components/ui/autocomplete";
import { Button } from "@/components/ui/button";
import { CommandHint } from "@/components/ui/command";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Kbd } from "@/components/ui/kbd";
import { fillNodes, useT } from "@/lib/i18n";
import {
  buildSettingsIndex,
  hintExcerpt,
  matchRanges,
  type SettingsResult,
  type SettingsResultGroup,
  searchSettings,
  searchTerms,
} from "./search";

/** The results' second line: a row's card or a card's group, then the matched description. */
function ResultContext({
  result,
  terms,
}: {
  result: SettingsResult;
  terms: readonly string[];
}): JSX.Element {
  const { t } = useT("settings");
  const excerpt = hintExcerpt(result, terms);
  if (!excerpt) return <>{result.context}</>;
  return (
    <>
      {fillNodes(t("search.context"), {
        context: result.context,
        excerpt: <AutocompleteMatch ranges={excerpt.ranges} text={excerpt.text} />,
      })}
    </>
  );
}

/**
 * The settings search: a field whose results, from all three pages, drop down under it, grouped
 * by page. Picking one runs `onSelect`; the field keeps the query, so focusing it again brings
 * the same list back. Escape closes the list, a second Escape clears the field. `variant`:
 * "field" sits at the end of the page tabs; "row" fills a phone's tab row, with Cancel after it.
 */
export function SettingsSearch({
  query,
  onQueryChange,
  onSelect,
  inputRef,
  variant,
  onCancel,
}: {
  query: string;
  onQueryChange: (query: string) => void;
  onSelect: (result: SettingsResult) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  variant: "field" | "row";
  onCancel?: () => void;
}): JSX.Element {
  const { t, lang } = useT("settings");
  const { t: tc } = useT();
  const index = useMemo(() => buildSettingsIndex(t), [t]);
  const groups = useMemo(() => searchSettings(index, query), [index, query]);
  const terms = useMemo(() => searchTerms(query), [query]);
  const count = groups.reduce((total, group) => total + group.items.length, 0);
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);
  const blank = query.trim() === "";
  const countText = t("search.results", { count });

  return (
    <Autocomplete
      // Always: a list reopened on a kept query (a click, "/", a page opened from a result) has
      // its first result ready for Enter, as the command menu does.
      autoHighlight="always"
      filter={null}
      itemToStringValue={(item: SettingsResult) => item.title}
      items={groups}
      locale={lang}
      onOpenChange={setOpen}
      onValueChange={(value, details) => {
        // Picking a result keeps the query in the field instead of the result's title.
        if (details.reason !== "item-press") onQueryChange(value);
      }}
      open={open && !blank}
      openOnInputClick
      value={query}
    >
      <div
        className={variant === "row" ? "flex w-full min-w-0 items-center gap-2" : "w-50 lg:w-62"}
        ref={anchorRef}
      >
        {/* Ghost: the tab row stays light, and the field shows only when used. */}
        <AutocompleteInputGroup render={<InputGroup variant="ghost" />}>
          <InputGroupAddon>
            <HugeiconsIcon icon={Search01Icon} aria-hidden="true" />
          </InputGroupAddon>
          <AutocompleteInput
            aria-keyshortcuts="/"
            aria-label={t("search.label")}
            // The phone row opens on a tap of the search button, to type right away.
            autoFocus={variant === "row"}
            onFocus={() => {
              if (!blank) setOpen(true);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || open || blank) return;
              event.preventDefault();
              onQueryChange("");
            }}
            placeholder={t("search.placeholder")}
            ref={inputRef}
            // As tall as a tab in the tab row; the phone row keeps the full touch height.
            render={
              <InputGroupInput
                nativeInput
                size={variant === "field" ? "sm" : "default"}
                type="search"
              />
            }
          />
          <InputGroupAddon align="inline-end">
            {query ? (
              <Button
                aria-label={t("search.clear")}
                onClick={() => {
                  onQueryChange("");
                  inputRef.current?.focus();
                }}
                size="icon-xs"
                variant="quiet"
              >
                <HugeiconsIcon icon={XIcon} aria-hidden="true" />
              </Button>
            ) : variant === "field" ? (
              <Kbd aria-hidden="true" variant="outline">
                /
              </Kbd>
            ) : null}
          </InputGroupAddon>
        </AutocompleteInputGroup>
        {variant === "row" ? (
          <Button onClick={onCancel} size="sm" variant="ghost">
            {tc("actions.cancel")}
          </Button>
        ) : null}
      </div>

      <AutocompletePopup
        align="end"
        anchor={anchorRef}
        width={variant === "row" ? "anchor" : "wide"}
      >
        <AutocompleteEmpty>{t("search.noResults", { query: query.trim() })}</AutocompleteEmpty>
        <AutocompleteList>
          {(group: SettingsResultGroup) => (
            <AutocompleteGroup items={group.items} key={group.page}>
              <AutocompleteGroupLabel>{t(`pages.${group.page}`)}</AutocompleteGroupLabel>
              <AutocompleteCollection>
                {(result: SettingsResult) => (
                  <AutocompleteItem
                    key={result.value}
                    onClick={() => onSelect(result)}
                    value={result}
                  >
                    <AutocompleteItemIcon>
                      <HugeiconsIcon icon={result.section.icon} aria-hidden="true" />
                    </AutocompleteItemIcon>
                    <AutocompleteItemText
                      description={<ResultContext result={result} terms={terms} />}
                      title={
                        <AutocompleteMatch
                          ranges={matchRanges(result.title, terms)}
                          text={result.title}
                        />
                      }
                    />
                  </AutocompleteItem>
                )}
              </AutocompleteCollection>
            </AutocompleteGroup>
          )}
        </AutocompleteList>
        {count > 0 ? (
          <AutocompleteFooter>
            <CommandHint keys={["↑", "↓"]} label={tc("shell.command.move")} />
            <CommandHint keys={["↵"]} label={tc("shell.command.open")} />
            <CommandHint keys={["Esc"]} label={tc("actions.close")} />
            <span className="ms-auto tabular-nums">{countText}</span>
          </AutocompleteFooter>
        ) : null}
        {/* No results: the empty message is announced already. */}
        <AutocompleteStatus>{blank || count === 0 ? null : countText}</AutocompleteStatus>
      </AutocompletePopup>
    </Autocomplete>
  );
}

/**
 * The phone's search row: it takes the tab row's place while open, scrolled up under the header
 * so the results have the screen above the keyboard.
 */
export function PhoneSettingsSearch(props: {
  query: string;
  onQueryChange: (query: string) => void;
  onSelect: (result: SettingsResult) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  onCancel: () => void;
}): JSX.Element {
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    rowRef.current?.scrollIntoView({ block: "start" });
  }, []);
  return (
    <div className="flex min-w-0 scroll-mt-14 items-center border-b pb-2" ref={rowRef}>
      <SettingsSearch variant="row" {...props} />
    </div>
  );
}
