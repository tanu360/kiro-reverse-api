import {
  EyeOffIcon,
  LanguagesIcon,
  LogOutIcon,
  PlusIcon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { useNavigate } from "@tanstack/react-router";
import {
  type CSSProperties,
  createContext,
  type JSX,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AnimatedIcon } from "@/components/shared/animated-icon";
import { AppIcon } from "@/components/shared/app-icon";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandCollection,
  CommandDialog,
  CommandDialogPopup,
  CommandDialogTrigger,
  CommandEmpty,
  CommandFooter,
  CommandFooterPill,
  CommandGroup,
  CommandGroupLabel,
  CommandHint,
  CommandInput,
  CommandItem,
  CommandItemNote,
  CommandList,
  createCommandDialogHandle,
} from "@/components/ui/command";
import { Kbd } from "@/components/ui/kbd";
import { Spinner } from "@/components/ui/spinner";
import { LANGS, useLanguage, useT } from "@/lib/i18n";
import { usePrivacy } from "@/lib/privacy";
import { cn } from "@/lib/utils";
import { LANGUAGE_NAMES } from "./language-switch";
import { NAV_ITEMS } from "./nav-items";
import { THEMES, useTheme } from "./theme-provider";
import { THEME_ICONS } from "./theme-switch";
import { useUpdateCheck } from "./update-check";
import { updateCheckRow, useSignOut } from "./user-menu";

interface CommandEntry {
  value: string;
  label: string;
  icon: IconSvgElement;
  verb: string;
  note?: string;
  search: string;
  searchAs?: string;
  busy?: boolean;
  keepOpen?: boolean;
  run: () => void;
}

interface CommandGroupEntry {
  value: string;
  label: string;
  items: CommandEntry[];
}

const PALETTE_GAP = 8;

interface CommandMenuContextValue {
  handle: ReturnType<typeof createCommandDialogHandle>;
  register: (trigger: HTMLButtonElement) => () => void;
}

const CommandMenuContext = createContext<CommandMenuContextValue | null>(null);

function useCommandMenu(): CommandMenuContextValue {
  const context = useContext(CommandMenuContext);
  if (!context) throw new Error("CommandMenuTrigger must be used within a CommandMenuProvider");
  return context;
}

function isMac(): boolean {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform);
}

function matches(entry: CommandEntry, query: string): boolean {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  return terms.every((term) => entry.search.includes(term));
}

export function CommandMenuProvider({ children }: { children: ReactNode }): JSX.Element {
  const { t } = useT();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState<CommandEntry | undefined>();
  const triggers = useRef(new Set<HTMLButtonElement>());
  const [handle] = useState(createCommandDialogHandle);
  const returnFocus = useRef(true);
  const [anchor, setAnchor] = useState<CSSProperties>();
  const { toggle: togglePrivacy } = usePrivacy();
  const { theme, setTheme } = useTheme();
  const { lang, setLang } = useLanguage();
  const { checking, checkNow, checkResult } = useUpdateCheck();
  const signOut = useSignOut();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey)) return;
      if (event.altKey || event.shiftKey) return;
      event.preventDefault();
      setOpen((value) => !value);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const register = useCallback((trigger: HTMLButtonElement) => {
    triggers.current.add(trigger);
    return () => {
      triggers.current.delete(trigger);
    };
  }, []);

  const place = useCallback(() => {
    const box = [...triggers.current]
      .map((trigger) => trigger.getBoundingClientRect())
      .find((rect) => rect.width > 0);
    if (!box) {
      setAnchor(undefined);
      return;
    }
    setAnchor({
      "--command-x": `${String(Math.round(box.left + box.width / 2))}px`,
      "--command-y": `${String(Math.round(box.bottom) + PALETTE_GAP)}px`,
    } as CSSProperties);
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("resize", place);
    };
  }, [open, place]);

  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setQuery("");
  }
  useEffect(() => {
    if (open) returnFocus.current = true;
  }, [open]);

  const groups = useMemo<CommandGroupEntry[]>(() => {
    const group = (
      value: string,
      label: string,
      verb: string,
      items: Omit<CommandEntry, "verb" | "search">[],
      keywords = "",
    ): CommandGroupEntry => ({
      value,
      label,
      items: items.map((item) => ({
        ...item,
        verb,
        search: `${item.searchAs ?? item.label} ${label} ${keywords}`.toLowerCase(),
      })),
    });
    const current = t("shell.command.current");
    const check = updateCheckRow(checkResult, t);
    return [
      group(
        "pages",
        t("shell.command.pages"),
        t("shell.command.open"),
        NAV_ITEMS.map((item) => ({
          value: `page-${item.id}`,
          label: t(item.labelKey),
          icon: item.icon,
          run: () => void navigate({ to: item.to }),
        })),
      ),
      group("actions", t("shell.command.actions"), t("shell.command.run"), [
        {
          value: "action-add-account",
          label: t("shell.addAccount"),
          icon: PlusIcon,
          run: () => void navigate({ to: "/accounts", search: { add: true } }),
        },
        {
          value: "action-privacy",
          label: t("shell.command.togglePrivacy"),
          icon: EyeOffIcon,
          run: togglePrivacy,
        },
        {
          value: "action-update",
          label: check.label,
          icon: check.icon,
          searchAs: t("shell.update.check"),
          busy: checking,
          keepOpen: true,
          run: () => {
            checkNow(() => {
              setOpen(false);
            });
          },
        },
        {
          value: "action-sign-out",
          label: t("shell.signOut"),
          icon: LogOutIcon,
          run: () => void signOut(),
        },
      ]),
      group(
        "theme",
        t("shell.theme.title"),
        t("shell.command.apply"),
        THEMES.map((mode) => ({
          value: `theme-${mode}`,
          label: t(`shell.theme.${mode}`),
          icon: THEME_ICONS[mode],
          note: mode === theme ? current : undefined,
          run: () => {
            setTheme(mode);
          },
        })),
        "appearance mode",
      ),
      group(
        "language",
        t("shell.language"),
        t("shell.command.apply"),
        LANGS.map((code) => ({
          value: `language-${code}`,
          label: LANGUAGE_NAMES[code],
          icon: LanguagesIcon,
          note: code === lang ? current : undefined,
          run: () => {
            setLang(code);
          },
        })),
        "locale",
      ),
    ];
  }, [
    t,
    navigate,
    togglePrivacy,
    checking,
    checkNow,
    checkResult,
    signOut,
    theme,
    setTheme,
    lang,
    setLang,
  ]);

  // Close first so focus returns to the page before a command moves it.
  const select = (entry: CommandEntry) => {
    if (entry.keepOpen) {
      entry.run();
      return;
    }
    returnFocus.current = false;
    setOpen(false);
    entry.run();
  };

  const value = useMemo(() => ({ handle, register }), [handle, register]);

  return (
    <CommandMenuContext.Provider value={value}>
      {children}
      <CommandDialog handle={handle} onOpenChange={setOpen} open={open}>
        <CommandDialogPopup
          aria-label={t("shell.search")}
          finalFocus={() => returnFocus.current}
          style={anchor}
        >
          <Command
            filter={(item, value) => matches(item as CommandEntry, value)}
            items={groups}
            onItemHighlighted={(item) => {
              setActive(item as CommandEntry | undefined);
            }}
            onValueChange={setQuery}
            value={query}
          >
            <CommandInput
              aria-label={t("shell.search")}
              placeholder={t("shell.command.placeholder")}
            />
            <CommandEmpty>{t("shell.command.noResults", { query: query.trim() })}</CommandEmpty>
            <CommandList>
              {(group: CommandGroupEntry) => (
                <CommandGroup items={group.items} key={group.value}>
                  <CommandGroupLabel>{group.label}</CommandGroupLabel>
                  <CommandCollection>
                    {(entry: CommandEntry) => (
                      <CommandItem
                        aria-busy={entry.busy ? true : undefined}
                        key={entry.value}
                        onClick={() => {
                          select(entry);
                        }}
                        value={entry}
                      >
                        {entry.busy ? (
                          <Spinner aria-hidden="true" />
                        ) : (
                          <HugeiconsIcon icon={entry.icon} aria-hidden="true" />
                        )}
                        <span className="truncate font-medium">{entry.label}</span>
                        {entry.note ? <CommandItemNote>{entry.note}</CommandItemNote> : null}
                      </CommandItem>
                    )}
                  </CommandCollection>
                </CommandGroup>
              )}
            </CommandList>
          </Command>
          <CommandFooter>
            <CommandFooterPill className="w-10 justify-center">
              <AppIcon className="size-5 rounded-sm" size={20} />
            </CommandFooterPill>
            {active ? (
              <CommandFooterPill className="gap-4 ps-4 pe-3 font-medium text-meta text-muted-foreground">
                <CommandHint className="text-foreground" keys={["↵"]} label={active.verb} />
                <CommandHint keys={["↑", "↓"]} label={t("shell.command.move")} />
              </CommandFooterPill>
            ) : null}
          </CommandFooter>
        </CommandDialogPopup>
      </CommandDialog>
    </CommandMenuContext.Provider>
  );
}

export function CommandMenuTrigger({
  variant = "field",
  className,
}: {
  variant?: "field" | "icon";
  className?: string;
}): JSX.Element {
  const { t } = useT();
  const { handle, register } = useCommandMenu();
  const ref = useCallback(
    (trigger: HTMLButtonElement | null) => (trigger ? register(trigger) : undefined),
    [register],
  );
  const shared = {
    "aria-keyshortcuts": "Meta+K Control+K",
    "aria-label": t("shell.search"),
    handle,
    ref,
  };

  if (variant === "icon") {
    return (
      <CommandDialogTrigger
        {...shared}
        render={<Button className={className} size="icon" variant="quiet" />}
      >
        <AnimatedIcon icon={Search01Icon} aria-hidden="true" />
      </CommandDialogTrigger>
    );
  }

  return (
    <CommandDialogTrigger
      {...shared}
      className={cn(
        "group focus-outline flex h-8 w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-field-border bg-field ps-3 pe-1.5 text-meta text-muted-foreground transition-[background-color,color] duration-150 ease-out hover:bg-field-hover hover:text-foreground aria-expanded:bg-field-hover aria-expanded:text-foreground pointer-coarse:h-10",
        className,
      )}
    >
      <HugeiconsIcon icon={Search01Icon} aria-hidden="true" className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate text-start">{t("shell.search")}</span>
      <Kbd
        aria-hidden="true"
        className="shrink-0 transition-colors group-hover:text-foreground group-aria-expanded:text-foreground"
      >
        {isMac() ? "⌘" : "Ctrl"} K
      </Kbd>
    </CommandDialogTrigger>
  );
}
