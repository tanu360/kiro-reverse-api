import {
  CircleCheckIcon,
  CircleXIcon,
  PlayIcon,
  PlusSignIcon,
  Search01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  type JSX,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
  useId,
  useState,
} from "react";
import { ModelLogo } from "@/components/shared/model-logo";
import { MODEL_MAKERS } from "@/components/shared/model-logos";
import { Button } from "@/components/ui/button";
import { CommandHint } from "@/components/ui/command";
import { Kbd } from "@/components/ui/kbd";
import { Spinner } from "@/components/ui/spinner";
import { formatDecimal } from "@/lib/format";
import { type TFunction, useT } from "@/lib/i18n";
import { modelOrigin } from "@/lib/model-maker";
import { cn } from "@/lib/utils";

type PickerRun =
  | { kind: "queued" }
  | { kind: "running" }
  | { kind: "ok"; seconds: number }
  | { kind: "err" };

const ESCAPE_KEY = "Esc";

// preventDefault keeps focus in the search field, which drives the arrow keys.
function keepSearchFocus(event: MouseEvent): void {
  event.preventDefault();
}

interface Family {
  key: string;
  name: string;
  models: string[];
}

function familiesOf(models: readonly string[], t: TFunction): Family[] {
  const byKey = new Map<string, Family>();
  for (const model of models) {
    const origin = modelOrigin(model);
    const key = origin ?? "other";
    let family = byKey.get(key);
    if (!family) {
      const name =
        origin === "kiro"
          ? t("test.family.kiro")
          : origin
            ? MODEL_MAKERS[origin].name
            : t("test.family.other");
      family = { key, name, models: [] };
      byKey.set(key, family);
    }
    family.models.push(model);
  }
  const families = [...byKey.values()];
  const other = families.findIndex((family) => family.key === "other");
  if (other >= 0) families.push(...families.splice(other, 1));
  return families;
}

function RunHint({ run }: { run: PickerRun | undefined }): JSX.Element | null {
  const { t, lang } = useT("accounts");
  if (!run) return null;
  if (run.kind === "ok") {
    return (
      <span className="inline-flex items-center gap-1 text-success-foreground tabular-nums">
        <HugeiconsIcon aria-hidden="true" className="size-3.5" icon={CircleCheckIcon} />
        {t("test.seconds", { seconds: formatDecimal(run.seconds, 1, lang) })}
      </span>
    );
  }
  if (run.kind === "err") {
    return (
      <span className="inline-flex items-center gap-1 text-destructive-foreground">
        <HugeiconsIcon aria-hidden="true" className="size-3.5" icon={CircleXIcon} />
        {t("test.status.failed")}
      </span>
    );
  }
  if (run.kind === "running") {
    return (
      <span className="inline-flex items-center gap-1.5 text-muted-foreground">
        <Spinner aria-hidden="true" className="size-3" />
        {t("test.status.running")}
      </span>
    );
  }
  return <span className="text-muted-foreground">{t("test.status.queued")}</span>;
}

export function TestModelPicker({
  models,
  picked,
  runs,
  onToggle,
  onSet,
  onAdd,
  onRun,
  count,
  canRun,
  searchRef,
}: {
  models: readonly string[];
  picked: ReadonlySet<string>;
  runs: Readonly<Partial<Record<string, PickerRun>>>;
  onToggle: (model: string, checked: boolean) => void;
  onSet: (models: readonly string[], checked: boolean) => void;
  onAdd: (model: string) => void;
  onRun: () => void;
  count: number;
  canRun: boolean;
  searchRef: RefObject<HTMLInputElement | null>;
}): JSX.Element {
  const { t } = useT("accounts");
  const { t: tc } = useT();
  const listId = useId();
  const optionId = useId();
  const [query, setQuery] = useState("");
  const [family, setFamily] = useState<string | null>(null);
  const [active, setActive] = useState(0);

  const families = familiesOf(models, t);
  const typed = query.trim();
  const needle = typed.toLowerCase();
  const shown = families
    .filter((group) => family === null || group.key === family)
    .map((group) => ({
      ...group,
      models: needle
        ? group.models.filter((model) => model.toLowerCase().includes(needle))
        : group.models,
    }))
    .filter((group) => group.models.length > 0);
  const canAdd = typed !== "" && !models.includes(typed);
  const inView = shown.flatMap((group) => group.models);
  const allInViewPicked = inView.every((model) => picked.has(model));
  const options = [...inView, ...(canAdd ? [null] : [])];
  const activeIndex = Math.min(active, options.length - 1);
  const domId = (index: number) => `${optionId}-${String(index)}`;

  const search = (value: string) => {
    setQuery(value);
    setActive(0);
  };
  const narrow = (key: string | null) => {
    setFamily(key);
    setActive(0);
  };
  const highlight = (next: number) => {
    setActive(next);
    document.getElementById(domId(next))?.scrollIntoView({ block: "nearest" });
  };

  const choose = (index: number) => {
    const option = options.at(index);
    if (option === undefined) return;
    if (option === null) {
      onAdd(typed);
      search("");
      return;
    }
    onToggle(option, !picked.has(option));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // An IME still composing owns Enter and the arrows.
    if (event.nativeEvent.isComposing) return;
    const last = options.length - 1;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (last < 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      highlight((activeIndex + step + options.length) % options.length);
    } else if ((event.key === "Home" || event.key === "End") && !query) {
      event.preventDefault();
      if (last >= 0) highlight(event.key === "Home" ? 0 : last);
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(activeIndex);
    }
  };

  const option = (model: string) => {
    const at = inView.indexOf(model);
    const selected = picked.has(model);
    return (
      <div
        aria-selected={selected}
        className={cn(
          "grid h-9 cursor-pointer grid-cols-[--spacing(4)_minmax(0,1fr)_auto_--spacing(4)] items-center gap-2.5 rounded-lg px-2 text-meta",
          selected && "bg-primary/6",
          at === activeIndex && (selected ? "bg-primary/10" : "bg-accent"),
        )}
        data-model={model}
        id={domId(at)}
        key={model}
        onClick={() => {
          choose(at);
        }}
        onKeyDown={onKeyDown}
        onMouseDown={keepSearchFocus}
        onPointerMove={() => {
          setActive(at);
        }}
        role="option"
        tabIndex={-1}
      >
        <ModelLogo model={model} />
        <span className="truncate font-mono text-foreground">{model}</span>
        <RunHint run={runs[model]} />
        {selected ? (
          <HugeiconsIcon
            aria-hidden="true"
            className="size-4 text-primary"
            icon={Tick02Icon}
            strokeWidth={2.5}
          />
        ) : (
          <span />
        )}
      </div>
    );
  };

  return (
    <div className="flex max-h-[min(var(--available-height),30rem)] w-full flex-col">
      <div className="flex h-12 shrink-0 items-center gap-2.5 border-border-subtle border-b ps-3.5 pe-3 text-muted-foreground">
        <HugeiconsIcon aria-hidden="true" className="size-4 shrink-0" icon={Search01Icon} />
        <input
          aria-activedescendant={activeIndex >= 0 ? domId(activeIndex) : undefined}
          aria-autocomplete="list"
          aria-controls={listId}
          aria-expanded="true"
          aria-label={t("test.searchModels")}
          autoComplete="off"
          className="h-full min-w-0 flex-1 bg-transparent p-0 text-foreground text-sm outline-none placeholder:text-muted-foreground"
          onChange={(event) => {
            search(event.target.value);
          }}
          onKeyDown={onKeyDown}
          placeholder={t("test.searchModels")}
          ref={searchRef}
          role="combobox"
          spellCheck={false}
          value={query}
        />
        <Kbd aria-hidden="true" className="shrink-0 pointer-coarse:hidden">
          {ESCAPE_KEY}
        </Kbd>
      </div>

      {families.length > 1 ? (
        <fieldset
          aria-label={t("test.familyFilter")}
          className="scrollbar-none scroll-fade-x m-0 flex min-w-0 shrink-0 gap-1.5 overflow-x-auto border-0 px-3 pt-2.5 pb-1"
        >
          {[{ key: null, name: t("test.allFamilies"), models }, ...families].map((group) => {
            const on = family === group.key;
            return (
              <button
                aria-pressed={on}
                className={cn(
                  "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-meta focus-visible:focus-outline",
                  on
                    ? "bg-foreground text-background"
                    : "text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)] hover:bg-accent hover:text-foreground",
                )}
                key={group.key ?? "all"}
                onClick={() => {
                  narrow(group.key);
                }}
                onMouseDown={keepSearchFocus}
                type="button"
              >
                {group.key ? <ModelLogo model={group.models[0]} /> : null}
                {group.name}
                <span
                  className={cn(
                    "tabular-nums",
                    on ? "opacity-80 dark:opacity-64" : "text-muted-foreground",
                  )}
                >
                  {group.models.length}
                </span>
              </button>
            );
          })}
        </fieldset>
      ) : null}

      <div
        aria-label={t("test.pickModels")}
        aria-multiselectable="true"
        className="scrollbar-none scroll-fade-y flex min-h-0 flex-col overflow-y-auto px-1.5 pt-1 pb-1.5"
        id={listId}
        role="listbox"
      >
        {shown.map((group) => (
          <fieldset aria-label={group.name} className="m-0 min-w-0 border-0 p-0" key={group.key}>
            <div className="px-2 pt-2.5 pb-1 text-meta text-muted-foreground">
              <span className="font-medium text-foreground">{group.name}</span>
              <span className="tabular-nums">{` · ${String(group.models.length)}`}</span>
            </div>
            {group.models.map(option)}
          </fieldset>
        ))}
        {canAdd
          ? (() => {
              const at = inView.length;
              return (
                <div
                  aria-selected={false}
                  className={cn(
                    "mt-1 flex h-9 cursor-pointer items-center gap-2.5 rounded-lg px-2 text-sm",
                    at === activeIndex && "bg-accent",
                  )}
                  id={domId(at)}
                  onClick={() => {
                    choose(at);
                  }}
                  onKeyDown={onKeyDown}
                  onMouseDown={keepSearchFocus}
                  onPointerMove={() => {
                    setActive(at);
                  }}
                  role="option"
                  tabIndex={-1}
                >
                  <HugeiconsIcon
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground"
                    icon={PlusSignIcon}
                  />
                  <span className="min-w-0 truncate">{t("test.addTyped", { model: typed })}</span>
                </div>
              );
            })()
          : null}
        {options.length === 0 ? (
          <p className="px-2 py-3 text-center text-muted-foreground text-sm">
            {t("test.noMatches")}
          </p>
        ) : null}
      </div>

      <div className="flex h-12 shrink-0 items-center gap-3 border-border-subtle border-t ps-3.5 pe-2 text-meta text-muted-foreground max-sm:ps-2">
        <span className="shrink-0 tabular-nums max-sm:hidden">
          {t("test.pickedCount", { count })}
        </span>
        <Button
          disabled={allInViewPicked}
          onClick={() => {
            onSet(inView, true);
          }}
          onMouseDown={keepSearchFocus}
          size="xs"
          variant="ghost"
        >
          {t("test.selectAll")}
        </Button>
        <Button
          disabled={picked.size === 0}
          onClick={() => {
            onSet([...picked], false);
          }}
          onMouseDown={keepSearchFocus}
          size="xs"
          variant="ghost"
        >
          {t("test.clearSelection")}
        </Button>
        <span className="flex h-5 min-w-0 flex-1 flex-wrap items-center justify-end overflow-hidden max-sm:hidden">
          <span aria-hidden="true" className="h-full" />
          <span className="flex shrink-0 items-center gap-3">
            <CommandHint keys={["↑", "↓"]} label={tc("shell.command.move")} />
            <CommandHint keys={["↵"]} label={t("test.keyPick")} />
          </span>
        </span>
        <Button className="max-sm:ms-auto" disabled={!canRun} onClick={onRun} size="xs">
          <HugeiconsIcon aria-hidden="true" icon={PlayIcon} />
          {t("test.runSelected", { count })}
        </Button>
      </div>
    </div>
  );
}
