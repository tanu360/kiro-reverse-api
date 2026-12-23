import {
  ArrowRight02Icon,
  Delete02Icon,
  EllipsisVerticalIcon,
  PencilEdit01Icon,
  PlusSignIcon,
  RegexIcon,
  TextSearchIcon,
  Tick02Icon,
  TriangleAlertIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type JSX, useId, useLayoutEffect, useRef, useState } from "react";
import { Code } from "@/components/shared/code";
import {
  ROW_DESCRIPTION,
  SETTINGS_ROW_X,
  SettingsEmptyRow,
  SettingsRow,
  SwitchField,
} from "@/components/shared/settings-rows";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useCompactActions } from "@/components/ui/compact-actions";
import {
  Dialog,
  DialogClose,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { queryKeys } from "@/lib/api/query-keys";
import { promptFilterQuery, updatePromptFilter } from "@/lib/api/settings";
import type { PromptFilterConfig, PromptFilterRule } from "@/lib/api/types";
import { useT } from "@/lib/i18n";
import { cn, keyByText } from "@/lib/utils";
import { useDraft } from "../lib/dirty";
import {
  isRegexRule,
  newRule,
  promptFilterBody,
  type RuleKind,
  regexFails,
  samePromptFilter,
} from "../lib/prompt-filter";
import { SECTION_ID } from "./sections";
import {
  fillNodes,
  RowAction,
  SaveFooter,
  SectionQuery,
  SettingsSection,
  useSectionSave,
} from "./settings-section";

type BuiltinKey = "filterClaudeCode" | "filterEnvNoise" | "filterStripBoundaries";

const BUILTIN_KEYS: readonly BuiltinKey[] = [
  "filterClaudeCode",
  "filterEnvNoise",
  "filterStripBoundaries",
];

const RULE_KINDS: readonly { kind: RuleKind; icon: IconSvgElement; labelKey: string }[] = [
  { kind: "lines-containing", icon: TextSearchIcon, labelKey: "promptFilter.kindContains" },
  { kind: "regex", icon: RegexIcon, labelKey: "promptFilter.kindRegex" },
];

interface EditorState {
  open: boolean;
  index: number | null;
  rule: PromptFilterRule;
  session: number;
}

export function PromptFilterCard(): JSX.Element {
  const { t } = useT("settings");
  const query = useQuery(promptFilterQuery());
  return (
    <SectionQuery id={SECTION_ID.promptFilter} query={query} title={t("promptFilter")}>
      {(config) => <PromptFilterForm config={config} />}
    </SectionQuery>
  );
}

function PromptFilterForm({ config }: { config: PromptFilterConfig }): JSX.Element {
  const { t } = useT("settings");
  const queryClient = useQueryClient();
  const draft = useDraft<PromptFilterConfig>(
    {
      filterClaudeCode: config.filterClaudeCode,
      filterEnvNoise: config.filterEnvNoise,
      filterStripBoundaries: config.filterStripBoundaries,
      rules: config.rules,
    },
    samePromptFilter,
  );
  const { save, feedback } = useSectionSave(
    (body: PromptFilterConfig) => updatePromptFilter(body),
    {
      onSaved: (sent) => {
        draft.commit(sent);
        queryClient.setQueryData(queryKeys.settings.promptFilter(), sent);
        void queryClient.invalidateQueries({ queryKey: queryKeys.settings.promptFilter() });
      },
    },
  );

  const setBuiltin = (key: BuiltinKey, value: boolean) => {
    draft.set((prev) => ({ ...prev, [key]: value }));
  };
  const rules = draft.value.rules;
  const setRule = (index: number, patch: Partial<PromptFilterRule>) => {
    draft.set((prev) => ({
      ...prev,
      rules: prev.rules.map((rule, i) => (i === index ? { ...rule, ...patch } : rule)),
    }));
  };
  // Defer focus until the row is gone, or the closing menu drops it to the page.
  const addButton = useRef<HTMLButtonElement>(null);
  const [removals, setRemovals] = useState(0);
  useLayoutEffect(() => {
    if (removals > 0) addButton.current?.focus();
  }, [removals]);
  const removeRule = (index: number) => {
    draft.set((prev) => ({ ...prev, rules: prev.rules.filter((_, i) => i !== index) }));
    setRemovals((count) => count + 1);
  };

  const total = BUILTIN_KEYS.length + rules.length;
  const on =
    BUILTIN_KEYS.filter((key) => draft.value[key]).length +
    rules.filter((rule) => rule.enabled).length;
  const setAll = (enabled: boolean) => {
    draft.set((prev) => ({
      ...prev,
      filterClaudeCode: enabled,
      filterEnvNoise: enabled,
      filterStripBoundaries: enabled,
      rules: prev.rules.map((rule) => (rule.enabled === enabled ? rule : { ...rule, enabled })),
    }));
  };
  const allId = useId();

  const [editor, setEditor] = useState<EditorState>(() => ({
    open: false,
    index: null,
    rule: newRule("lines-containing", rules),
    session: 0,
  }));
  const openEditor = (index: number | null) => {
    setEditor((prev) => ({
      open: true,
      index,
      rule: (index === null ? undefined : rules[index]) ?? newRule("lines-containing", rules),
      session: prev.session + 1,
    }));
  };
  const applyEditor = (rule: PromptFilterRule) => {
    const { index } = editor;
    draft.set((prev) => ({
      ...prev,
      rules:
        index === null
          ? [...prev.rules, rule]
          : prev.rules.map((current, i) => (i === index ? rule : current)),
    }));
    setEditor((prev) => ({ ...prev, open: false }));
  };

  const builtins: { key: BuiltinKey; hint: JSX.Element | string }[] = [
    { key: "filterClaudeCode", hint: t("filterClaudeCodeHint") },
    { key: "filterEnvNoise", hint: t("filterEnvNoiseHint") },
    {
      key: "filterStripBoundaries",
      hint: (
        <>
          {fillNodes(t("filterStripBoundariesHint"), {
            start: <Code>--- SYSTEM PROMPT ---</Code>,
            end: <Code>--- END SYSTEM PROMPT ---</Code>,
          })}
        </>
      ),
    },
  ];

  return (
    <SettingsSection
      actions={
        <AllToggle
          describedBy={allId}
          label={t("promptFilter.all")}
          off={on === 0}
          on={total > 0 && on === total}
          onChange={setAll}
        />
      }
      badge={
        <Badge id={allId} size="sm" tone={total > 0 && on === total ? "success" : "neutral"}>
          <span aria-hidden="true">
            {on}/{total}
          </span>
          <span className="sr-only">{t("promptFilter.onCount", { count: total, on, total })}</span>
        </Badge>
      }
      footer={
        <SaveFooter
          dirty={draft.dirty}
          onReload={draft.reload}
          feedback={feedback}
          serverChanged={draft.serverChanged}
        />
      }
      hint={t("promptFilterHint")}
      id={SECTION_ID.promptFilter}
      onSubmit={() => {
        save(promptFilterBody(draft.value));
      }}
      title={t("promptFilter")}
    >
      {builtins.map(({ key, hint }) => (
        <SwitchField
          checked={draft.value[key]}
          description={hint}
          key={key}
          onCheckedChange={(value) => {
            setBuiltin(key, value);
          }}
          title={t(key)}
        />
      ))}

      <SettingsRow
        control={
          <RowAction>
            <Button
              aria-label={t("promptFilter.addRule")}
              onClick={() => {
                openEditor(null);
              }}
              ref={addButton}
              size="sm"
              variant="secondary"
            >
              <HugeiconsIcon icon={PlusSignIcon} aria-hidden="true" />
              {t("promptFilter.addRule")}
            </Button>
          </RowAction>
        }
        controlWidth="actions"
        description={fillNodes(t("customRulesHint"), { group: <Code>$1</Code> })}
        status={
          <Badge size="sm" tone="neutral">
            {rules.length}
          </Badge>
        }
        title={t("customRules")}
      />

      {rules.length === 0 ? (
        <SettingsEmptyRow>{t("promptFilter.noRules")}</SettingsEmptyRow>
      ) : (
        <ol className="[&>li+li]:border-border-subtle [&>li+li]:border-t">
          {keyByText(rules, (rule) => rule.id).map(({ key, item: rule }, index) => (
            <RuleRow
              index={index}
              key={key}
              onDelete={() => {
                removeRule(index);
              }}
              onEdit={() => {
                openEditor(index);
              }}
              onToggle={(enabled) => {
                setRule(index, { enabled });
              }}
              rule={rule}
            />
          ))}
        </ol>
      )}

      <Dialog
        onOpenChange={(open) => {
          if (!open) setEditor((prev) => ({ ...prev, open: false }));
        }}
        open={editor.open}
      >
        <RuleEditor
          isNew={editor.index === null}
          key={editor.session}
          onApply={applyEditor}
          rule={editor.rule}
        />
      </Dialog>
    </SettingsSection>
  );
}

function RuleRow({
  rule,
  index,
  onToggle,
  onEdit,
  onDelete,
}: {
  rule: PromptFilterRule;
  index: number;
  onToggle: (enabled: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
}): JSX.Element {
  const { t } = useT("settings");
  const regex = isRegexRule(rule);
  const invalid = regex && regexFails(rule.match);
  const name = rule.name.trim() || t("promptFilter.unnamed");

  return (
    <li
      aria-label={t("promptFilter.ruleLabel", { n: index + 1 })}
      className={cn(SETTINGS_ROW_X, "flex items-center gap-x-4 py-4 sm:gap-x-8")}
      data-rule-index={index}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-h-5 min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span
            className={cn(
              "line-clamp-2 min-w-0 font-medium text-sm wrap-anywhere",
              rule.name.trim() && rule.enabled ? "text-foreground" : "text-muted-foreground",
            )}
          >
            {name}
          </span>
          <Badge
            className={cn(!rule.enabled && "opacity-64")}
            icon={regex ? RegexIcon : TextSearchIcon}
            iconStyle="line"
            size="sm"
            tone={regex ? "primary" : "neutral"}
          >
            {regex ? t("promptFilter.typeRegex") : t("promptFilter.typeContains")}
          </Badge>
        </div>
        <RuleSummary rule={rule} />
        {invalid ? (
          <p className="flex items-center gap-1.5 text-warning-foreground text-xs">
            <HugeiconsIcon
              icon={TriangleAlertIcon}
              aria-hidden="true"
              className="size-3.5 shrink-0"
            />
            {t("promptFilter.invalidRegex")}
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <Menu>
          <MenuTrigger
            render={
              <Button
                aria-label={t("promptFilter.ruleActions", { name })}
                size="icon-sm"
                variant="quiet"
              />
            }
          >
            <HugeiconsIcon icon={EllipsisVerticalIcon} aria-hidden="true" />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={onEdit}>
              <HugeiconsIcon icon={PencilEdit01Icon} aria-hidden="true" />
              {t("promptFilter.editRule")}
            </MenuItem>
            <MenuSeparator />
            <MenuItem onClick={onDelete} variant="destructive">
              <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
              {t("promptFilter.deleteRule")}
            </MenuItem>
          </MenuPopup>
        </Menu>
        <Switch
          aria-label={t("promptFilter.enabledFor", { name })}
          checked={rule.enabled}
          onCheckedChange={onToggle}
        />
      </div>
    </li>
  );
}

function RuleSummary({ rule }: { rule: PromptFilterRule }): JSX.Element {
  const { t } = useT("settings");
  const regex = isRegexRule(rule);
  const replace = regex ? (rule.replace ?? "") : "";
  const side = "min-w-0 max-sm:line-clamp-2 max-sm:break-all sm:truncate";
  return (
    <p className="flex min-w-0 flex-col gap-0.5 text-muted-foreground text-xs sm:flex-row sm:items-center sm:gap-1.5">
      <code className={side}>{rule.match}</code>
      <span className="flex min-w-0 items-center gap-1.5">
        <HugeiconsIcon icon={ArrowRight02Icon} aria-hidden="true" className="size-3 shrink-0" />
        {replace ? (
          <code className={side}>{replace}</code>
        ) : (
          <span className={side}>
            {regex ? t("promptFilter.deletesMatch") : t("promptFilter.removesLine")}
          </span>
        )}
      </span>
    </p>
  );
}

function RuleEditor({
  rule: initial,
  isNew,
  onApply,
}: {
  rule: PromptFilterRule;
  isNew: boolean;
  onApply: (rule: PromptFilterRule) => void;
}): JSX.Element {
  const { t } = useT("settings");
  const id = useId();
  const [rule, setRule] = useState(initial);
  const set = (patch: Partial<PromptFilterRule>) => {
    setRule((prev) => ({ ...prev, ...patch }));
  };
  const regex = isRegexRule(rule);
  const invalid = regex && rule.match !== "" && regexFails(rule.match);
  const ready = rule.match.trim() !== "";

  return (
    <DialogPopup size="xl">
      <form
        className="flex min-h-0 flex-col"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          // Portalled but still inside the card's form in React: keep this submit from saving it.
          event.stopPropagation();
          if (ready) onApply(rule);
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {isNew ? t("promptFilter.addRule") : t("promptFilter.editRule")}
          </DialogTitle>
        </DialogHeader>
        <DialogPanel className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] sm:gap-3">
            <div className="flex min-w-0 flex-col gap-2">
              <Label htmlFor={`${id}-name`}>{t("promptFilter.name")}</Label>
              <Input
                maxLength={64}
                id={`${id}-name`}
                onChange={(event) => {
                  set({ name: event.target.value });
                }}
                placeholder={t("promptFilter.unnamed")}
                value={rule.name}
              />
            </div>
            <div className="flex min-w-0 flex-col gap-2">
              <Label id={`${id}-type`}>{t("promptFilter.type")}</Label>
              <Select
                items={RULE_KINDS.map(({ kind, labelKey }) => ({
                  value: kind,
                  label: t(labelKey),
                }))}
                onValueChange={(next) => {
                  if (next) set({ type: next as RuleKind });
                }}
                value={regex ? "regex" : "lines-containing"}
              >
                <SelectTrigger aria-labelledby={`${id}-type`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  {RULE_KINDS.map(({ kind, icon, labelKey }) => (
                    <SelectItem key={kind} value={kind}>
                      <HugeiconsIcon icon={icon} aria-hidden="true" />
                      {t(labelKey)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-match`}>{t("promptFilter.match")}</Label>
            <Input
              maxLength={1000}
              aria-describedby={`${id}-match-hint`}
              id={`${id}-match`}
              onChange={(event) => {
                set({ match: event.target.value });
              }}
              placeholder={
                regex
                  ? t("promptFilter.matchPlaceholderRegex")
                  : t("promptFilter.matchPlaceholderContains")
              }
              spellCheck={false}
              value={rule.match}
            />
            {invalid ? (
              <p
                className="flex items-center gap-1.5 text-warning-foreground text-xs"
                id={`${id}-match-hint`}
                role="status"
              >
                <HugeiconsIcon
                  icon={TriangleAlertIcon}
                  aria-hidden="true"
                  className="size-3.5 shrink-0"
                />
                {t("promptFilter.invalidRegex")}
              </p>
            ) : (
              <p className={ROW_DESCRIPTION} id={`${id}-match-hint`}>
                {regex ? t("promptFilter.matchHintRegex") : t("promptFilter.matchHintContains")}
              </p>
            )}
          </div>
          {regex ? (
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-replace`}>{t("promptFilter.replace")}</Label>
              <Input
                maxLength={1000}
                aria-describedby={`${id}-replace-hint`}
                id={`${id}-replace`}
                onChange={(event) => {
                  set({ replace: event.target.value });
                }}
                spellCheck={false}
                value={rule.replace ?? ""}
              />
              <p className={ROW_DESCRIPTION} id={`${id}-replace-hint`}>
                {fillNodes(t("promptFilter.replaceHint"), { group: <Code>$1</Code> })}
              </p>
            </div>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="ghost" />}>
            {t("common:actions.cancel")}
          </DialogClose>
          <Button disabled={!ready} type="submit">
            <HugeiconsIcon icon={isNew ? PlusSignIcon : Tick02Icon} aria-hidden="true" />
            {isNew ? t("promptFilter.addRule") : t("promptFilter.apply")}
          </Button>
        </DialogFooter>
      </form>
    </DialogPopup>
  );
}

function AllToggle({
  label,
  on,
  off,
  describedBy,
  onChange,
}: {
  label: string;
  on: boolean;
  off: boolean;
  describedBy: string;
  onChange: (checked: boolean) => void;
}): JSX.Element {
  const compact = useCompactActions();
  return (
    <Label variant="option">
      <Checkbox
        aria-describedby={describedBy}
        checked={on}
        indeterminate={!on && !off}
        onCheckedChange={(checked) => {
          onChange(checked);
        }}
      />
      <span className={compact ? "sr-only" : undefined}>{label}</span>
    </Label>
  );
}
