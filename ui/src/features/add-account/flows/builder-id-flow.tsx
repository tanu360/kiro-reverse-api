import { ExternalLinkIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type JSX, type SubmitEvent, useEffect, useRef, useState } from "react";
import { CopyButton } from "@/components/shared/copy-button";
import { ExternalLink } from "@/components/shared/external-link";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useLatest } from "@/hooks/use-latest";
import { pollBuilderId, startBuilderId } from "@/lib/api/auth-flows";
import { isApiError } from "@/lib/api/errors";
import { useT } from "@/lib/i18n";
import {
  FlowError,
  type FlowFailure,
  FlowNote,
  FlowSteps,
  RegionField,
  SubmitButton,
  UrlBox,
} from "../fields";
import { FlowFooter, useFlow, useFormId, useReportBusy } from "../flow-context";
import { useFocusAfter } from "../focus";
import { parseRegion } from "../lib/region";
import { reloginRegion } from "../lib/relogin-method";
import { useReloginFlow } from "../relogin";

const DEFAULT_INTERVAL_S = 5;
const MAX_NETWORK_RETRIES = 3;

interface DeviceCode {
  userCode: string;
  verificationUri: string;
}

export function BuilderIdFlow(): JSX.Element {
  const { t } = useT("add-account");
  const { sessions } = useFlow();
  const relogin = useReloginFlow();
  const formId = useFormId();
  const [region, setRegion] = useState(() => reloginRegion(relogin.target));
  const [regionError, setRegionError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [code, setCode] = useState<DeviceCode | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [failure, setFailure] = useState<FlowFailure | null>(null);
  useReportBusy(starting);
  const focusAfter = useFocusAfter(starting);
  const regionRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLDivElement>(null);

  const latest = useLatest({ relogin, focusAfter });

  useEffect(
    () => () => {
      sessions.stopBuilderId();
    },
    [sessions],
  );

  const schedule = (generation: number, intervalS: number, networkFailures: number) => {
    const poll = async () => {
      const sessionId = sessions.builderIdSession;
      if (!sessionId || !sessions.isCurrent(generation)) return;
      const { relogin: again, focusAfter: refocus } = latest.current;
      try {
        const res = await pollBuilderId({ sessionId });
        if (!sessions.isCurrent(generation) || sessions.builderIdSession !== sessionId) return;
        if (res.completed) {
          sessions.stopBuilderId();
          again.finish(res);
          return;
        }
        setReconnecting(false);
        schedule(generation, res.interval || intervalS, 0);
      } catch (error) {
        if (!sessions.isCurrent(generation) || sessions.builderIdSession !== sessionId) return;
        if (isApiError(error) && error.status === 0 && networkFailures < MAX_NETWORK_RETRIES) {
          setReconnecting(true);
          schedule(generation, intervalS, networkFailures + 1);
          return;
        }
        sessions.stopBuilderId();
        setCode(null);
        setReconnecting(false);
        setStarting(true);
        try {
          if (!(await again.resolveMismatch(error, setFailure))) setFailure({ error });
        } finally {
          setStarting(false);
        }
        refocus(regionRef);
      }
    };
    sessions.pollBuilderIdAfter(intervalS * 1000, () => void poll());
  };

  const onStart = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (starting) return;
    setFailure(null);
    const parsed = parseRegion(region);
    if (!parsed.ok) {
      setRegionError(t("regionInvalid"));
      focusAfter(regionRef);
      return;
    }
    setRegionError(null);
    setStarting(true);
    const generation = sessions.generation;
    try {
      const res = await startBuilderId({
        region: parsed.region,
        reloginAccountId: relogin.accountId,
      });
      if (!sessions.isCurrent(generation)) return;
      sessions.startBuilderId(res.sessionId);
      setCode({ userCode: res.userCode, verificationUri: res.verificationUri });
      focusAfter(codeRef);
      schedule(generation, res.interval || DEFAULT_INTERVAL_S, 0);
    } catch (error) {
      if (sessions.isCurrent(generation)) {
        setFailure({ error });
        focusAfter(regionRef);
      }
    } finally {
      setStarting(false);
    }
  };

  if (code) {
    return (
      <div className="flex flex-col gap-4">
        <FlowSteps
          steps={[
            {
              state: "done",
              title: t("builderid.stepCode"),
              children: (
                <div
                  className="flex max-w-full items-center gap-2 self-start rounded-lg focus-outline"
                  ref={codeRef}
                  tabIndex={-1}
                >
                  <span className="sr-only">{t("builderid.userCode")}</span>
                  <UserCode code={code.userCode} />
                  <CopyButton
                    label={t("builderid.copyCode")}
                    size="icon-sm"
                    value={code.userCode}
                    variant="quiet"
                  />
                </div>
              ),
            },
            {
              state: "current",
              title: t("builderid.stepApprove"),
              children: (
                <>
                  <FlowNote>{t("builderid.verifyCode")}</FlowNote>
                  <UrlBox label={t("builderid.verifyUrl")} url={code.verificationUri} />
                </>
              ),
            },
            {
              state: "todo",
              title: relogin.target ? t("relogin.stepDone") : t("stepAdded"),
              children: (
                <p
                  aria-live="polite"
                  className="flex items-center gap-2 text-muted-foreground text-sm"
                  role="status"
                >
                  <Spinner aria-hidden="true" className="size-4" />
                  {reconnecting ? t("builderid.reconnecting") : t("builderid.waiting")}
                </p>
              ),
            },
          ]}
        />
        <FlowFooter>
          <Button render={<ExternalLink href={code.verificationUri} />}>
            {t("builderid.openPage")}
            <HugeiconsIcon aria-hidden="true" icon={ExternalLinkIcon} />
          </Button>
        </FlowFooter>
      </div>
    );
  }

  return (
    <form
      className="flex flex-col gap-5"
      id={formId}
      noValidate
      onSubmit={(event) => void onStart(event)}
    >
      <FlowSteps
        steps={[
          {
            state: "current",
            title: t("builderid.stepCode"),
            children: <FlowNote>{t("builderid.startNote")}</FlowNote>,
          },
          { state: "todo", title: t("builderid.stepApprove") },
          { state: "todo", title: relogin.target ? t("relogin.stepDone") : t("stepAdded") },
        ]}
      />
      <RegionField
        disabled={starting}
        error={regionError}
        inputRef={regionRef}
        onChange={setRegion}
        value={region}
      />
      <FlowError failure={failure} />
      <FlowFooter>
        <SubmitButton busy={starting} formId={formId} label={t("startSignIn")} />
      </FlowFooter>
    </form>
  );
}

function UserCode({ code }: { code: string }): JSX.Element {
  const chars = Array.from(code, (char, position) => ({ char, id: `${String(position)}${char}` }));
  return (
    <kbd className="flex min-w-0 items-center gap-1 font-mono font-semibold text-xl sm:gap-1.5">
      <span className="sr-only">{code}</span>
      {chars.map(({ char, id }) =>
        char === "-" ? (
          <span aria-hidden="true" className="px-0.5 text-muted-foreground" key={id}>
            –
          </span>
        ) : (
          <span
            aria-hidden="true"
            className="flex h-10 w-8 min-w-0 items-center justify-center rounded-lg border border-border-subtle bg-surface-2"
            key={id}
          >
            {char}
          </span>
        ),
      )}
    </kbd>
  );
}
