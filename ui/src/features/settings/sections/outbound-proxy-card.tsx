import {
  CircleCheckIcon,
  CircleSlashIcon,
  ClipboardPasteIcon,
  Delete02Icon,
  InformationCircleIcon,
  PencilEdit01Icon,
  PlusSignIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type JSX, useId, useMemo, useRef, useState } from "react";
import { Code } from "@/components/shared/code";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { OptionSelect } from "@/components/shared/option-select";
import { PasswordInput } from "@/components/shared/password-input";
import { SettingsRow } from "@/components/shared/settings-rows";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Fieldset, FieldsetLegend } from "@/components/ui/fieldset";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { proxyPoolQuery } from "@/lib/api/proxy-pool";
import { queryKeys } from "@/lib/api/query-keys";
import { proxyQuery, updateProxyConfig } from "@/lib/api/settings";
import type { ProxyConfig } from "@/lib/api/types";
import { useT } from "@/lib/i18n";
import { digitsOnly } from "@/lib/input-filters";
import {
  applyHostInput,
  buildProxyUrl,
  isValidProxyPort,
  PROXY_HOST_PROBLEM_KEYS,
  type ProxyModel,
  parseProxyUrl,
  proxyHostProblem,
  schemeForType,
} from "../lib/proxy-url";
import { SECTION_ID } from "./sections";
import {
  DialogSaveButton,
  FooterSaveError,
  fillNodes,
  RowActionError,
  SectionQuery,
  SettingsGroup,
  useSavedThenClose,
  useSectionSave,
} from "./settings-section";

type ProxyKind = "socks5" | "http" | "https";

const KINDS: readonly { value: ProxyKind; labelKey: string; hint: string }[] = [
  { value: "socks5", labelKey: "proxySocks5", hint: "proxySocks5Hint" },
  { value: "http", labelKey: "proxyHttp", hint: "proxyHttpHint" },
  { value: "https", labelKey: "proxyHttps", hint: "proxyProtocolHint" },
];

function kindOf(model: ProxyModel): ProxyKind {
  if (model.type === "socks5") return "socks5";
  return model.scheme === "https" ? "https" : "http";
}

function withKind(model: ProxyModel, kind: ProxyKind): ProxyModel {
  if (kind === "socks5") {
    return { ...model, type: "socks5", scheme: schemeForType("socks5", model.scheme) };
  }
  return { ...model, type: "http", scheme: kind };
}

const PASTE_EXAMPLE = "socks5://user:pass@host:1080";
// No maxLength: the browser would cut a pasted full proxy URL before it is parsed.
const HOST_MAX = 253;

function address(model: ProxyModel): string {
  const host = model.host.includes(":") ? `[${model.host}]` : model.host;
  return model.port ? `${host}:${model.port}` : host;
}

export function OutboundProxyCard(): JSX.Element {
  const { t } = useT("settings");
  const query = useQuery(proxyQuery());
  return (
    <SectionQuery id={SECTION_ID.outboundProxy} query={query} title={t("proxySettings")}>
      {(config) => <OutboundProxyPanel config={config} />}
    </SectionQuery>
  );
}

function OutboundProxyPanel({ config }: { config: ProxyConfig }): JSX.Element {
  const { t } = useT("settings");
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const server = useMemo(() => parseProxyUrl(config.proxyURL), [config.proxyURL]);
  const direct = server.type === "none";
  const pool = useQuery(proxyPoolQuery()).data;
  const poolInUse = pool?.mode === "on" && pool.proxies.length > 0;
  let hint = t("proxyHint");
  if (poolInUse) hint = pool.directFallback ? t("proxyHintPoolOn") : t("proxyHintPoolOnNoFallback");
  const [editor, setEditor] = useState({ open: false, session: 0 });
  const editRef = useRef<HTMLButtonElement>(null);
  const removeRef = useRef<HTMLButtonElement>(null);
  const savedClose = useSavedThenClose(() => {
    setEditor((prev) => ({ ...prev, open: false }));
  });
  const { save, saving, feedback } = useSectionSave(
    (proxyURL: string) => updateProxyConfig({ proxyURL }),
    {
      onSaved: (proxyURL) => {
        queryClient.setQueryData(queryKeys.settings.proxy(), { proxyURL });
        void queryClient.invalidateQueries({ queryKey: queryKeys.settings.proxy() });
        if (proxyURL !== "") savedClose.done();
        else editRef.current?.focus();
      },
    },
  );
  const [removing, setRemoving] = useState(false);
  const send = (proxyURL: string) => {
    setRemoving(proxyURL === "");
    save(proxyURL);
  };
  const openEditor = () => {
    if (!saving) feedback.dismiss();
    savedClose.reset();
    setEditor((prev) => ({ open: true, session: prev.session + 1 }));
  };
  const closeEditor = () => {
    if (!removing && !saving) feedback.dismiss();
    setEditor((prev) => ({ ...prev, open: false }));
  };

  const onRemove = async () => {
    const confirmed = await confirm({
      title: t("proxyRemoveTitle"),
      description: t("proxyRemoveBody"),
      confirmLabel: t("proxyRemove"),
      variant: "danger",
    });
    if (confirmed) send("");
  };

  const kind = KINDS.find((item) => item.value === kindOf(server)) ?? KINDS[0];
  const status = direct ? (
    <Badge icon={CircleSlashIcon} size="sm" tone="neutral">
      {t("proxyStatusDirect")}
    </Badge>
  ) : (
    <Badge icon={CircleCheckIcon} size="sm" tone="success">
      {t("proxyStatusVia", { type: t(kind.labelKey) })}
    </Badge>
  );
  const user = server.username.trim();

  return (
    <SettingsGroup
      badge={status}
      description={hint}
      id={SECTION_ID.outboundProxy}
      title={t("proxySettings")}
    >
      <SettingsRow
        control={
          <fieldset className="flex min-w-0 flex-wrap items-center gap-2 @xl/settings-row:justify-end">
            <Button onClick={openEditor} ref={editRef} size="sm" variant="secondary">
              <HugeiconsIcon icon={direct ? PlusSignIcon : PencilEdit01Icon} aria-hidden="true" />
              {direct ? t("proxySetUp") : t("common:actions.edit")}
            </Button>
            {direct ? null : (
              <Button
                aria-label={t("proxyRemove")}
                loading={saving && removing}
                onClick={() => void onRemove()}
                ref={removeRef}
                size="sm"
                variant="danger"
              >
                <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
                {t("remove")}
              </Button>
            )}
          </fieldset>
        }
        controlWidth="actions"
        description={
          direct ? t("proxyNoneHint") : user ? t("proxyAuthAs", { user }) : t("proxyAuthNone")
        }
        notice={
          removing && feedback.error != null && !direct ? (
            <RowActionError
              error={feedback.error}
              focusTarget={removeRef}
              onDismiss={feedback.dismiss}
              onRetry={() => {
                send("");
              }}
            />
          ) : null
        }
        title={
          direct ? (
            t("proxyDirectTitle")
          ) : (
            <span className="wrap-anywhere font-mono text-meta" translate="no">
              {address(server)}
            </span>
          )
        }
      />

      <Dialog
        onOpenChange={(open) => {
          if (!open) closeEditor();
        }}
        open={editor.open}
      >
        <ProxyEditor
          error={removing ? null : feedback.error}
          initial={server}
          key={editor.session}
          onDismissError={feedback.dismiss}
          onSave={send}
          saved={savedClose.saved}
          saving={saving && !removing}
        />
      </Dialog>
    </SettingsGroup>
  );
}

function ProxyEditor({
  initial,
  saving,
  saved,
  error,
  onSave,
  onDismissError,
}: {
  initial: ProxyModel;
  saving: boolean;
  saved: boolean;
  error: unknown;
  onSave: (proxyURL: string) => void;
  onDismissError: () => void;
}): JSX.Element {
  const { t } = useT("settings");
  const id = useId();
  const saveRef = useRef<HTMLButtonElement>(null);
  const isNew = initial.type === "none";
  const [model, setModel] = useState<ProxyModel>(() =>
    isNew ? { ...initial, type: "socks5", scheme: "socks5" } : initial,
  );
  const [addressError, setAddressError] = useState(false);
  const update = (next: ProxyModel) => {
    setAddressError(false);
    if (error != null) onDismissError();
    setModel(next);
  };

  const onHostChange = (value: string) => {
    update(applyHostInput(model, value));
  };

  const kind = kindOf(model);
  const kindHint = KINDS.find((item) => item.value === kind)?.hint ?? "proxySocks5Hint";
  const hostProblem =
    model.host.trim().length > HOST_MAX ? "invalid" : proxyHostProblem(model.host);
  const portValid = isValidProxyPort(model.port.trim());
  const hostInvalid = addressError && hostProblem !== null;
  const portInvalid = addressError && !portValid;
  const tipId = `${id}-address-tip`;

  return (
    <DialogPopup size="xl">
      <form
        className="flex min-h-0 flex-col"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (saving || saved) return;
          if (hostProblem !== null || !portValid) {
            setAddressError(true);
            return;
          }
          onSave(buildProxyUrl(model));
        }}
      >
        <DialogHeader>
          <DialogTitle>{isNew ? t("proxySetUp") : t("proxyEdit")}</DialogTitle>
          <DialogDescription>{t("proxyApplyNote")}</DialogDescription>
        </DialogHeader>
        <DialogPanel className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-[8rem_minmax(0,1fr)_6rem] sm:gap-3">
            <div className="flex min-w-0 flex-col gap-2">
              <Label id={`${id}-type`}>{t("proxyType")}</Label>
              <OptionSelect
                aria-labelledby={`${id}-type`}
                onChange={(next) => {
                  update(withKind(model, next));
                }}
                options={KINDS.map((item) => ({ value: item.value, label: t(item.labelKey) }))}
                value={kind}
              />
            </div>
            <Field className="min-w-0 items-stretch" invalid={hostInvalid}>
              <FieldLabel>{t("proxyHost")}</FieldLabel>
              <Input
                aria-describedby={tipId}
                autoComplete="off"
                onChange={(event) => {
                  onHostChange(event.target.value);
                }}
                placeholder={t("proxyHostPlaceholder")}
                spellCheck={false}
                value={model.host}
              />
              {hostInvalid ? (
                <FieldError match>{t(PROXY_HOST_PROBLEM_KEYS[hostProblem])}</FieldError>
              ) : null}
            </Field>
            <Field className="min-w-0 items-stretch" invalid={portInvalid}>
              <FieldLabel>{t("proxyPort")}</FieldLabel>
              <Input
                autoComplete="off"
                inputMode="numeric"
                maxLength={5}
                onChange={(event) => {
                  update({ ...model, port: digitsOnly(event.target.value, 5) });
                }}
                placeholder={t("proxyPortPlaceholder")}
                value={model.port}
              />
              {portInvalid ? <FieldError match>{t("proxyPortInvalid")}</FieldError> : null}
            </Field>
          </div>

          <Fieldset className="flex min-w-0 flex-col gap-3">
            <FieldsetLegend className="flex items-center gap-2">
              {t("proxyAuth")}
              <Badge size="sm" tone="neutral">
                {t("proxyOptional")}
              </Badge>
            </FieldsetLegend>
            <div className="grid gap-4 sm:grid-cols-2 sm:gap-3">
              <Field className="min-w-0 items-stretch">
                <FieldLabel>{t("proxyUsername")}</FieldLabel>
                <Input
                  maxLength={255}
                  autoComplete="off"
                  onChange={(event) => {
                    update({ ...model, username: event.target.value });
                  }}
                  spellCheck={false}
                  value={model.username}
                />
              </Field>
              <Field className="min-w-0 items-stretch">
                <FieldLabel>{t("proxyPassword")}</FieldLabel>
                <PasswordInput
                  maxLength={255}
                  autoComplete="new-password"
                  disabled={model.username.trim() === ""}
                  onChange={(password) => {
                    update({ ...model, password });
                  }}
                  value={model.password}
                />
                {model.username.trim() === "" ? (
                  <FieldDescription>{t("proxyPasswordNeedsUsername")}</FieldDescription>
                ) : null}
              </Field>
            </div>
          </Fieldset>

          <ul className="flex flex-col gap-2 text-muted-foreground text-xs/normal">
            <li className="flex gap-2">
              <HugeiconsIcon
                icon={InformationCircleIcon}
                aria-hidden="true"
                className="mt-px size-3.5 shrink-0"
              />
              <span className="text-pretty">{t(kindHint)}</span>
            </li>
            <li className="flex gap-2" id={tipId}>
              <HugeiconsIcon
                icon={ClipboardPasteIcon}
                aria-hidden="true"
                className="mt-px size-3.5 shrink-0"
              />
              <span className="text-pretty">
                {fillNodes(t("proxyPasteTip"), { example: <Code>{PASTE_EXAMPLE}</Code> })}
              </span>
            </li>
          </ul>
          {error != null ? (
            <FooterSaveError error={error} onDismiss={onDismissError} saveRef={saveRef} />
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="ghost" />}>
            {t("common:actions.cancel")}
          </DialogClose>
          <DialogSaveButton ref={saveRef} saved={saved} saving={saving} />
        </DialogFooter>
      </form>
    </DialogPopup>
  );
}
