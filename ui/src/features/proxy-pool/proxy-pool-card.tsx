import {
  Delete02Icon,
  PencilEdit01Icon,
  PlusSignIcon,
  Pulse01Icon,
  Wifi01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type JSX, memo, useEffect, useMemo, useRef, useState } from "react";
import { ActionError } from "@/components/shared/action-error";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { InfoHint } from "@/components/shared/info-hint";
import { OptionSelect } from "@/components/shared/option-select";
import { RelativeTime } from "@/components/shared/relative-time";
import {
  RowNote,
  SETTINGS_ROW_X,
  SettingsEmptyRow,
  SettingsRow,
  SwitchField,
} from "@/components/shared/settings-rows";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CardPanel } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { SECTION_ID } from "@/features/settings/sections/sections";
import { SectionQuery, SettingsGroup } from "@/features/settings/sections/settings-section";
import { useLatest } from "@/hooks/use-latest";
import { announce } from "@/lib/announce";
import {
  adoptDetectedProxy,
  checkAllPoolProxies,
  checkDetectedProxy,
  checkPoolProxy,
  type DetectedProxy,
  type PoolProxy,
  type PoolProxyHealth,
  type PoolProxyState,
  type ProxyPoolSettingsPatch,
  type ProxyPoolView,
  proxyPoolQuery,
  removePoolProxy,
  setPoolProxyEnabled,
  updateProxyPoolSettings,
} from "@/lib/api/proxy-pool";
import { queryKeys } from "@/lib/api/query-keys";
import { formatDuration, formatDurationMs } from "@/lib/format";
import { fillNodes, useT } from "@/lib/i18n";
import { useMaskText } from "@/lib/privacy";
import { cn } from "@/lib/utils";
import { proxyFailureSentence } from "./lib/pool-failure";
import {
  countChips,
  intervalOptions,
  poolErrorMessage,
  proxyName,
  stateLook,
} from "./lib/pool-model";
import { ProxyEditor } from "./proxy-pool-editor";

export function ProxyPoolCard(): JSX.Element {
  const { t } = useT("proxy-pool");
  const query = useQuery(proxyPoolQuery());
  return (
    <SectionQuery id={SECTION_ID.proxyPool} query={query} title={t("card.title")}>
      {(view) => <ProxyPoolPanel view={view} />}
    </SectionQuery>
  );
}

type RowAction = "switch" | "test" | "remove" | "adopt";

function rowControl(id: string, action: RowAction): HTMLElement | null {
  const card = document.getElementById(SECTION_ID.proxyPool);
  const controls = card?.querySelectorAll<HTMLElement>(`[data-action="${action}"]`) ?? [];
  return [...controls].find((control) => control.dataset.proxy === id) ?? null;
}

interface PoolFailure {
  error: unknown;
  retry: () => void;
  focus: () => void;
  moot?: (view: ProxyPoolView) => boolean;
}

type Attempt<T> = { ok: true; value: T } | { ok: false; error: unknown };

async function attempt<T>(request: () => Promise<T>): Promise<Attempt<T>> {
  try {
    return { ok: true, value: await request() };
  } catch (error) {
    return { ok: false, error };
  }
}

function hasRow(view: ProxyPoolView, id: string): boolean {
  return (
    view.proxies.some((item) => item.id === id) || view.detected.some((item) => item.id === id)
  );
}

interface Refocus {
  done: (view: ProxyPoolView) => boolean;
  focus: () => void;
}

function toggled(set: ReadonlySet<string>, id: string, on: boolean): ReadonlySet<string> {
  const next = new Set(set);
  if (on) next.add(id);
  else next.delete(id);
  return next;
}

function ProxyPoolPanel({ view }: { view: ProxyPoolView }): JSX.Element {
  const { t, lang } = useT("proxy-pool");
  // Proxy logins are often e-mail addresses, so privacy mode must mask proxy names.
  const mask = useMaskText();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const [pending, setPending] = useState<ProxyPoolSettingsPatch | null>(null);
  const [testing, setTesting] = useState<ReadonlySet<string>>(new Set());
  const [switching, setSwitching] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [failure, setFailure] = useState<PoolFailure | null>(null);
  const [editor, setEditor] = useState<{ open: boolean; session: number; proxy?: PoolProxy }>({
    open: false,
    session: 0,
  });
  const addRef = useRef<HTMLButtonElement>(null);
  const checkAllRef = useRef<HTMLButtonElement>(null);
  const modeRef = useRef<HTMLElement>(null);
  const fallbackRef = useRef<HTMLElement>(null);
  const intervalRef = useRef<HTMLButtonElement>(null);
  const refocus = useRef<Refocus | null>(null);

  useEffect(() => {
    const target = refocus.current;
    if (!target?.done(view)) return;
    refocus.current = null;
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest('[role="alertdialog"]')) return;
    target.focus();
  }, [view]);

  if (failure?.moot?.(view)) setFailure(null);

  const store = (next: ProxyPoolView) => {
    queryClient.setQueryData(queryKeys.settings.proxyPool(), next);
  };
  const reload = () => queryClient.invalidateQueries({ queryKey: queryKeys.settings.proxyPool() });
  const showFailure = (next: PoolFailure): boolean => {
    const now = queryClient.getQueryData<ProxyPoolView>(queryKeys.settings.proxyPool());
    if (now && next.moot?.(now)) return false;
    setFailure(next);
    return true;
  };

  const focusRow = (id: string, action: RowAction) => {
    (rowControl(id, action) ?? addRef.current)?.focus();
  };

  const settings = useMutation({
    mutationFn: updateProxyPoolSettings,
    onMutate: (patch) => {
      setPending(patch);
      setFailure(null);
    },
    onSuccess: (next) => {
      store(next);
      announce(t("common:form.saved"));
    },
    onError: (error, patch) => {
      const control =
        patch.mode !== undefined
          ? modeRef
          : patch.directFallback !== undefined
            ? fallbackRef
            : intervalRef;
      // Use mutate: saveSettings in this closure is from a render where the save was pending.
      setFailure({
        error,
        retry: () => {
          settings.mutate(patch);
        },
        focus: () => control.current?.focus(),
      });
    },
    onSettled: () => {
      setPending(null);
    },
  });
  const saveSettings = (patch: ProxyPoolSettingsPatch) => {
    if (!settings.isPending) settings.mutate(patch);
  };

  const checkAll = useMutation({
    mutationFn: checkAllPoolProxies,
    onMutate: () => {
      setFailure(null);
    },
    onSuccess: ({ view, finished }) => {
      store(view);
      announce(t(finished ? "card.checkAllDone" : "card.checkAllRunning"));
    },
    onError: (error) => {
      setFailure({
        error,
        retry: () => {
          checkAll.mutate();
        },
        focus: () => checkAllRef.current?.focus(),
      });
    },
  });

  const runTest = async (id: string, name: string, check: () => Promise<PoolProxyHealth>) => {
    setFailure(null);
    setTesting((prev) => toggled(prev, id, true));
    const result = await attempt(check);
    await reload();
    setTesting((prev) => toggled(prev, id, false));
    if (!result.ok) {
      showFailure({
        error: result.error,
        retry: () => void runTest(id, name, check),
        focus: () => {
          focusRow(id, "test");
        },
        moot: (next) => !hasRow(next, id),
      });
      return;
    }
    const { status, failures, errorCode, errorStatus } = result.value;
    announce(
      status === "ok" && !failures
        ? t("card.testOk", { name })
        : t("card.testFailed", { name, error: proxyFailureSentence(errorCode, errorStatus, t) }),
    );
  };
  const test = (proxy: PoolProxy) =>
    runTest(proxy.id, mask(proxyName(proxy)), () =>
      checkPoolProxy(proxy.id).then(({ proxy: checked }) => checked.health),
    );
  const testDetected = (proxy: DetectedProxy) =>
    runTest(proxy.id, mask(proxy.url), () =>
      checkDetectedProxy(proxy.id).then(({ detected }) => detected.health),
    );

  const toggle = async (proxy: PoolProxy, enabled: boolean) => {
    setFailure(null);
    setSwitching((prev) => new Map(prev).set(proxy.id, enabled));
    const result = await attempt(() => setPoolProxyEnabled(proxy.id, enabled));
    await reload();
    setSwitching((prev) => {
      const next = new Map(prev);
      next.delete(proxy.id);
      return next;
    });
    if (!result.ok) {
      showFailure({
        error: result.error,
        retry: () => void toggle(proxy, enabled),
        focus: () => {
          focusRow(proxy.id, "switch");
        },
        moot: (next) => !hasRow(next, proxy.id),
      });
      return;
    }
    const name = mask(proxyName(proxy));
    announce(enabled ? t("card.switchedOn", { name }) : t("card.switchedOff", { name }));
  };

  const runAdopt = async (proxy: DetectedProxy) => {
    setFailure(null);
    const adopted = (next: ProxyPoolView) =>
      !next.detected.some((item) => item.id === proxy.id && item.canAdopt);
    const mine: Refocus = {
      done: adopted,
      focus: () => {
        focusRow(proxy.id, "test");
      },
    };
    refocus.current = mine;
    setBusy((prev) => toggled(prev, proxy.id, true));
    const result = await attempt(() => adoptDetectedProxy(proxy.id));
    await reload();
    setBusy((prev) => toggled(prev, proxy.id, false));
    if (
      !result.ok &&
      showFailure({
        error: result.error,
        retry: () => void runAdopt(proxy),
        focus: () => {
          focusRow(proxy.id, "adopt");
        },
        moot: adopted,
      })
    ) {
      if (refocus.current === mine) refocus.current = null;
      return;
    }
    announce(t("detected.adopted", { name: mask(proxy.url) }));
  };

  const adopt = async (proxy: DetectedProxy) => {
    const confirmed = await confirm({
      title: t("detected.adoptTitle"),
      description: t("detected.adoptBody", { name: mask(proxy.url) }),
      confirmLabel: t("detected.adopt"),
    });
    if (confirmed) await runAdopt(proxy);
  };

  const runRemove = async (proxy: PoolProxy, order: readonly string[]) => {
    setFailure(null);
    const gone = (next: ProxyPoolView) => !next.proxies.some((item) => item.id === proxy.id);
    const mine: Refocus = {
      done: gone,
      focus: () => {
        const index = order.indexOf(proxy.id);
        for (const id of [...order.slice(index + 1), ...order.slice(0, index).reverse()]) {
          const control = rowControl(id, "remove");
          if (control) {
            control.focus();
            return;
          }
        }
        addRef.current?.focus();
      },
    };
    refocus.current = mine;
    setBusy((prev) => toggled(prev, proxy.id, true));
    const result = await attempt(() => removePoolProxy(proxy.id));
    await reload();
    setBusy((prev) => toggled(prev, proxy.id, false));
    if (
      !result.ok &&
      showFailure({
        error: result.error,
        retry: () => void runRemove(proxy, order),
        focus: () => {
          focusRow(proxy.id, "remove");
        },
        moot: gone,
      })
    ) {
      if (refocus.current === mine) refocus.current = null;
      return;
    }
    announce(t("card.removed"));
  };

  const remove = async (proxy: PoolProxy) => {
    const name = mask(proxyName(proxy));
    const last = view.mode === "on" && view.proxies.length === 1;
    const confirmed = await confirm({
      title: t("card.removeTitle"),
      description: last ? t("card.removeLastBody", { name }) : t("card.removeBody", { name }),
      confirmLabel: t("actions.remove"),
      variant: "danger",
    });
    if (confirmed) {
      await runRemove(
        proxy,
        view.proxies.map((item) => item.id),
      );
    }
  };

  const on = (pending?.mode ?? view.mode) === "on";
  const fallback = pending?.directFallback ?? view.directFallback;
  const interval = pending?.checkIntervalMin ?? view.checkIntervalMin;
  const empty = view.proxies.length === 0;
  const anyProxy = !empty || view.detected.length > 0;
  const poolInUse = on && !empty;
  const poolCheckable = view.proxies.some((proxy) => proxy.enabled);
  const nothingToCheck = !(on && poolCheckable) && view.detected.length === 0;
  const checkAllEmpty = !poolCheckable && view.detected.length === 0;
  const openEditor = (proxy?: PoolProxy) => {
    setEditor((prev) => ({ open: true, session: prev.session + 1, proxy }));
  };

  const latest = useLatest({ test, toggle, remove, openEditor, testDetected, adopt });
  const rowActions = useMemo<ProxyRowActions>(
    () => ({
      onTest: (proxy) => void latest.current.test(proxy),
      onToggle: (proxy, enabled) => void latest.current.toggle(proxy, enabled),
      onEdit: (proxy) => {
        latest.current.openEditor(proxy);
      },
      onRemove: (proxy) => void latest.current.remove(proxy),
    }),
    [latest],
  );
  const detectedActions = useMemo<DetectedRowActions>(
    () => ({
      onTest: (proxy) => void latest.current.testDetected(proxy),
      onAdopt: (proxy) => void latest.current.adopt(proxy),
    }),
    [latest],
  );

  return (
    <SettingsGroup
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            onClick={() => {
              openEditor();
            }}
            ref={addRef}
            size="sm"
            variant="secondary"
          >
            <HugeiconsIcon icon={PlusSignIcon} aria-hidden="true" />
            {t("card.add")}
          </Button>
          {anyProxy ? (
            <Button
              disabled={checkAllEmpty}
              loading={checkAll.isPending}
              onClick={() => {
                checkAll.mutate();
              }}
              ref={checkAllRef}
              size="sm"
              variant="secondary"
            >
              <HugeiconsIcon icon={Pulse01Icon} aria-hidden="true" />
              {t("card.checkAll")}
            </Button>
          ) : null}
        </div>
      }
      badge={
        <Badge size="sm" tone="neutral">
          {view.proxies.length}
        </Badge>
      }
      description={t("card.hint")}
      id={SECTION_ID.proxyPool}
      title={t("card.title")}
    >
      {failure ? (
        <CardPanel>
          <ActionError
            error={failure.error}
            message={poolErrorMessage(failure.error, t)}
            onFocusLost={() => {
              refocus.current = { done: () => true, focus: failure.focus };
            }}
            onDismiss={() => {
              setFailure(null);
              failure.focus();
            }}
            onRetry={() => {
              failure.focus();
              failure.retry();
            }}
          />
        </CardPanel>
      ) : null}
      <SwitchField
        checked={on}
        description={empty && !on ? t("card.modeNeedsProxy") : t("card.modeHint")}
        disabled={(empty && !on) || settings.isPending}
        onCheckedChange={(checked) => {
          saveSettings({ mode: checked ? "on" : "off" });
        }}
        notes={
          on && empty ? (
            <RowNote role="status" tone="warning">
              {t("card.emptyOnWarning")}
            </RowNote>
          ) : null
        }
        switchRef={modeRef}
        title={t("card.modeTitle")}
      />
      <SwitchField
        checked={fallback}
        description={poolInUse ? t("card.fallbackHint") : t("card.fallbackUnused")}
        disabled={!poolInUse || settings.isPending}
        onCheckedChange={(directFallback) => {
          saveSettings({ directFallback });
        }}
        switchRef={fallbackRef}
        title={t("card.fallbackTitle")}
      />
      <SettingsRow
        control={
          <OptionSelect
            disabled={nothingToCheck || settings.isPending}
            onChange={(checkIntervalMin) => {
              saveSettings({ checkIntervalMin });
            }}
            options={intervalOptions(interval).map((minutes) => ({
              value: minutes,
              label:
                minutes === 0
                  ? t("card.intervalOff")
                  : t("card.intervalEvery", {
                      interval: formatDuration(minutes * 60, lang, "long"),
                    }),
            }))}
            triggerRef={intervalRef}
            value={interval}
          />
        }
        description={nothingToCheck ? t("card.intervalUnused") : t("card.intervalHint")}
        title={t("card.intervalTitle")}
      />

      {anyProxy ? <CountsRow view={view} /> : null}

      {empty ? (
        <SettingsEmptyRow>{t("card.empty")}</SettingsEmptyRow>
      ) : (
        view.proxies.map((proxy) => (
          <ProxyRow
            actions={rowActions}
            key={proxy.id}
            maxFailures={view.maxFailures}
            proxy={proxy}
            removing={busy.has(proxy.id)}
            switchingTo={switching.get(proxy.id)}
            testing={testing.has(proxy.id)}
          />
        ))
      )}

      {view.detected.length > 0 ? (
        <>
          <SettingsRow
            description={t("detected.hint")}
            status={
              <Badge size="sm" tone="neutral">
                {view.detected.length}
              </Badge>
            }
            title={t("detected.title")}
          />
          {view.detected.map((proxy) => (
            <DetectedRow
              actions={detectedActions}
              adopting={busy.has(proxy.id)}
              key={proxy.id}
              proxy={proxy}
              testing={testing.has(proxy.id)}
            />
          ))}
        </>
      ) : null}

      <Dialog
        onOpenChange={(open) => {
          if (!open) setEditor((prev) => ({ ...prev, open: false }));
        }}
        open={editor.open}
      >
        <ProxyEditor
          key={editor.session}
          onClose={() => {
            setEditor((prev) => ({ ...prev, open: false }));
          }}
          onSaved={() => void reload()}
          proxy={editor.proxy}
        />
      </Dialog>
    </SettingsGroup>
  );
}

function CountsRow({ view }: { view: ProxyPoolView }): JSX.Element {
  const { t } = useT("proxy-pool");
  return (
    <p
      className={`${SETTINGS_ROW_X} flex flex-wrap items-center gap-2 py-4`}
      data-slot="settings-row"
    >
      <span className="sr-only">{t("counts.label")}</span>
      {countChips(view.counts).map((chip) => (
        <Badge dot key={chip.key} size="sm" tone={chip.tone}>
          {t(chip.key, { count: chip.count })}
        </Badge>
      ))}
    </p>
  );
}

function CheckFacts({ proxy }: { proxy: PoolProxy | DetectedProxy }): JSX.Element {
  const { t, lang } = useT("proxy-pool");
  const { checkedAt, latencyMs } = proxy.health;
  return (
    <>
      <span>
        {checkedAt
          ? fillNodes(t("card.checkedAt"), {
              time: <RelativeTime value={Math.floor(checkedAt / 1000)} />,
            })
          : t("card.notChecked")}
      </span>
      {proxy.state === "healthy" && latencyMs ? (
        <span className="tabular-nums">{formatDurationMs(latencyMs, true, lang)}</span>
      ) : null}
    </>
  );
}

function hasStateNote(state: PoolProxyState): boolean {
  return state === "off" || state === "auto_disabled" || state === "unhealthy";
}

function StateNote({
  proxy,
  maxFailures,
}: {
  proxy: PoolProxy | DetectedProxy;
  maxFailures?: number;
}): JSX.Element | null {
  const { t } = useT("proxy-pool");
  const mask = useMaskText();
  const { lastError, errorCode, errorStatus, failures = 0 } = proxy.health;
  let lead: string;
  let tone: string;
  if (proxy.state === "off") {
    lead = t("card.offNote");
    tone = "text-muted-foreground";
  } else if (proxy.state === "auto_disabled") {
    lead = t("card.autoDisabledNote", { max: maxFailures ?? 3 });
    tone = "text-destructive-foreground";
  } else if (proxy.state === "unhealthy") {
    lead =
      maxFailures !== undefined
        ? t("card.strikesNote", { count: failures, max: maxFailures })
        : t("detected.failingNote", { count: failures });
    tone = "text-warning-foreground";
  } else {
    return null;
  }
  const error = proxy.state === "off" ? failures > 0 && lastError : lastError;
  const join = t("common:text.joinSentences");
  return (
    <p className={cn(SETTINGS_ROW_X, "wrap-anywhere pb-4 text-xs", tone)}>
      {error
        ? fillNodes(join, {
            first: lead,
            second: fillNodes(join, {
              first: t("card.lastError", {
                error: proxyFailureSentence(errorCode, errorStatus, t),
              }),
              second: (
                <InfoHint hint={mask(error)} variant="link">
                  {t("card.lastErrorDetails")}
                </InfoHint>
              ),
            }),
          })
        : lead}
    </p>
  );
}

interface ProxyRowActions {
  onTest: (proxy: PoolProxy) => void;
  onToggle: (proxy: PoolProxy, enabled: boolean) => void;
  onEdit: (proxy: PoolProxy) => void;
  onRemove: (proxy: PoolProxy) => void;
}

interface DetectedRowActions {
  onTest: (proxy: DetectedProxy) => void;
  onAdopt: (proxy: DetectedProxy) => void;
}

const ProxyRow = memo(function ProxyRow({
  proxy,
  maxFailures,
  testing,
  switchingTo,
  removing,
  actions,
}: {
  proxy: PoolProxy;
  maxFailures: number;
  testing: boolean;
  switchingTo?: boolean;
  removing: boolean;
  actions: ProxyRowActions;
}): JSX.Element {
  const { t } = useT("proxy-pool");
  const mask = useMaskText();
  const look = stateLook(proxy.state);
  const name = mask(proxyName(proxy));
  const noted = hasStateNote(proxy.state);
  return (
    <div className="min-w-0">
      <SettingsRow
        className={noted ? "pb-3" : undefined}
        control={
          <fieldset className="flex min-w-0 flex-wrap items-center gap-2 @xl/settings-row:justify-end">
            <Switch
              aria-label={t("card.switchLabel", { name })}
              checked={switchingTo ?? proxy.enabled}
              data-action="switch"
              data-proxy={proxy.id}
              disabled={switchingTo !== undefined}
              onCheckedChange={(next) => {
                actions.onToggle(proxy, next);
              }}
            />
            <Button
              aria-description={name}
              data-action="test"
              data-proxy={proxy.id}
              loading={testing}
              onClick={() => {
                actions.onTest(proxy);
              }}
              size="sm"
              variant="secondary"
            >
              <HugeiconsIcon icon={Wifi01Icon} aria-hidden="true" />
              {t("actions.test")}
            </Button>
            <Button
              aria-description={name}
              onClick={() => {
                actions.onEdit(proxy);
              }}
              size="sm"
              variant="secondary"
            >
              <HugeiconsIcon icon={PencilEdit01Icon} aria-hidden="true" />
              {t("common:actions.edit")}
            </Button>
            <Button
              aria-description={name}
              data-action="remove"
              data-proxy={proxy.id}
              loading={removing}
              onClick={() => {
                actions.onRemove(proxy);
              }}
              size="sm"
              variant="danger"
            >
              <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
              {t("actions.remove")}
            </Button>
          </fieldset>
        }
        controlWidth="actions"
        description={
          <span className="flex flex-wrap gap-x-3 gap-y-1">
            {proxy.label ? (
              <span className="wrap-anywhere font-mono" translate="no">
                {proxy.url}
              </span>
            ) : null}
            {proxy.username ? (
              <span>{t("card.signsInAs", { user: mask(proxy.username) })}</span>
            ) : null}
            <CheckFacts proxy={proxy} />
            <span className="tabular-nums">{t("card.accounts", { count: proxy.accounts })}</span>
          </span>
        }
        status={
          <Badge dot size="sm" tone={look.tone}>
            {t(look.key)}
          </Badge>
        }
        title={
          proxy.label ? (
            mask(proxy.label)
          ) : (
            <span className="wrap-anywhere font-mono text-meta" translate="no">
              {proxy.url}
            </span>
          )
        }
      />
      {noted ? <StateNote maxFailures={maxFailures} proxy={proxy} /> : null}
    </div>
  );
});

const DetectedRow = memo(function DetectedRow({
  proxy,
  testing,
  adopting,
  actions,
}: {
  proxy: DetectedProxy;
  testing: boolean;
  adopting: boolean;
  actions: DetectedRowActions;
}): JSX.Element {
  const { t } = useT("proxy-pool");
  const mask = useMaskText();
  const look = stateLook(proxy.state);
  const accounts = proxy.accountIds.length;
  const noted = hasStateNote(proxy.state);
  return (
    <div className="min-w-0">
      <SettingsRow
        className={noted ? "pb-3" : undefined}
        control={
          <fieldset className="flex min-w-0 flex-wrap items-center gap-2 @xl/settings-row:justify-end">
            <Button
              aria-description={proxy.url}
              data-action="test"
              data-proxy={proxy.id}
              loading={testing}
              onClick={() => {
                actions.onTest(proxy);
              }}
              size="sm"
              variant="secondary"
            >
              <HugeiconsIcon icon={Wifi01Icon} aria-hidden="true" />
              {t("actions.test")}
            </Button>
            {proxy.canAdopt ? (
              <Button
                aria-description={proxy.url}
                data-action="adopt"
                data-proxy={proxy.id}
                loading={adopting}
                onClick={() => {
                  actions.onAdopt(proxy);
                }}
                size="sm"
                variant="secondary"
              >
                <HugeiconsIcon icon={PlusSignIcon} aria-hidden="true" />
                {t("detected.adopt")}
              </Button>
            ) : null}
          </fieldset>
        }
        controlWidth="actions"
        description={
          <span className="flex flex-wrap gap-x-3 gap-y-1">
            {proxy.global ? <span>{t("detected.global")}</span> : null}
            {accounts > 0 ? <span>{t("detected.ownOf", { count: accounts })}</span> : null}
            {proxy.username ? (
              <span>{t("card.signsInAs", { user: mask(proxy.username) })}</span>
            ) : null}
            <CheckFacts proxy={proxy} />
            {proxy.inPool ? <span>{t("detected.inPool")}</span> : null}
            {proxy.username || proxy.hasPassword ? <span>{t("detected.notShared")}</span> : null}
          </span>
        }
        status={
          <span className="flex flex-wrap items-center gap-2">
            <Badge dot size="sm" tone={look.tone}>
              {t(look.key)}
            </Badge>
            <Badge size="sm" tone="primary">
              {t("detected.badge")}
            </Badge>
          </span>
        }
        title={
          <span className="wrap-anywhere font-mono text-meta" translate="no">
            {proxy.url}
          </span>
        }
      />
      {noted ? <StateNote proxy={proxy} /> : null}
    </div>
  );
});
