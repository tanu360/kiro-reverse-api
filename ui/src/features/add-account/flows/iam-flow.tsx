import { type JSX, type SubmitEvent, useRef, useState } from "react";
import { TruncatedText } from "@/components/shared/truncated-text";
import { Input } from "@/components/ui/input";
import { completeIamSso, startIamSso } from "@/lib/api/auth-flows";
import { useT } from "@/lib/i18n";
import {
  FlowError,
  type FlowFailure,
  FlowNote,
  FlowSteps,
  FormField,
  RegionField,
  SubmitButton,
  UrlBox,
} from "../fields";
import { FlowFooter, useFlow, useFormId, useReportBusy } from "../flow-context";
import { stepFocus, useFocusAfter } from "../focus";
import { parseRegion } from "../lib/region";
import { reloginRegion } from "../lib/relogin-method";
import { useReloginFlow } from "../relogin";

export function IamFlow(): JSX.Element {
  const { t } = useT("add-account");
  const { sessions } = useFlow();
  const relogin = useReloginFlow();
  const formId = useFormId();
  const [startUrl, setStartUrl] = useState("");
  const [region, setRegion] = useState(() => reloginRegion(relogin.target));
  const [callbackUrl, setCallbackUrl] = useState("");
  const [authorizeUrl, setAuthorizeUrl] = useState("");
  const [startedRegion, setStartedRegion] = useState("");
  const [errors, setErrors] = useState<{ startUrl?: string; region?: string; callback?: string }>(
    {},
  );
  const [failure, setFailure] = useState<FlowFailure | null>(null);
  const [pending, setPending] = useState(false);
  useReportBusy(pending);
  const focusAfter = useFocusAfter(pending);
  const startUrlRef = useRef<HTMLInputElement>(null);
  const regionRef = useRef<HTMLInputElement>(null);
  const callbackRef = useRef<HTMLInputElement>(null);

  const start = async () => {
    const parsed = parseRegion(region);
    const nextErrors = {
      startUrl: startUrl.trim() ? undefined : t("iam.startUrlRequired"),
      region: parsed.ok ? undefined : t("regionInvalid"),
    };
    setErrors(nextErrors);
    if (nextErrors.startUrl || !parsed.ok) {
      focusAfter(nextErrors.startUrl ? startUrlRef : regionRef);
      return;
    }
    const generation = sessions.generation;
    setPending(true);
    try {
      const res = await startIamSso({
        startUrl: startUrl.trim(),
        region: parsed.region,
        reloginAccountId: relogin.accountId,
      });
      if (!sessions.isCurrent(generation)) return;
      sessions.startIam(res.sessionId);
      setStartedRegion(parsed.region);
      setAuthorizeUrl(res.authorizeUrl);
      focusAfter(stepFocus(formId, callbackRef));
    } catch (error) {
      if (sessions.isCurrent(generation)) {
        setFailure({ error });
        focusAfter(startUrlRef);
      }
    } finally {
      setPending(false);
    }
  };

  const complete = async () => {
    const callback = callbackUrl.trim();
    if (!callback) {
      setErrors({ callback: t("callbackRequired") });
      focusAfter(callbackRef);
      return;
    }
    setErrors({});
    const generation = sessions.generation;
    setPending(true);
    try {
      const res = await completeIamSso({ sessionId: sessions.iamSession, callbackUrl: callback });
      if (!sessions.isCurrent(generation)) return;
      relogin.finish(res);
    } catch (error) {
      if (!sessions.isCurrent(generation)) return;
      if (await relogin.resolveMismatch(error, setFailure)) {
        if (!sessions.isCurrent(generation)) return;
        sessions.endIam();
        setAuthorizeUrl("");
        setCallbackUrl("");
        focusAfter(startUrlRef);
        return;
      }
      setFailure({ error });
      focusAfter(callbackRef);
    } finally {
      setPending(false);
    }
  };

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    setFailure(null);
    void (authorizeUrl ? complete() : start());
  };

  const started = Boolean(authorizeUrl);
  return (
    <form
      className="flex flex-col gap-4 outline-none"
      id={formId}
      noValidate
      onSubmit={onSubmit}
      tabIndex={-1}
    >
      {started ? (
        <>
          <FlowNote>
            <TruncatedText>
              {t("iam.summary", { url: startUrl.trim(), region: startedRegion })}
            </TruncatedText>
          </FlowNote>
          <FlowSteps
            steps={[
              {
                state: "done",
                title: t("iam.stepOpen"),
                children: <UrlBox label={t("iam.loginUrl")} url={authorizeUrl} />,
              },
              {
                state: "current",
                title: t("iam.stepPaste"),
                children: (
                  <>
                    <FlowNote>{t("iam.completeLogin")}</FlowNote>
                    <FormField error={errors.callback} label={t("callbackUrl")}>
                      <Input
                        maxLength={2048}
                        autoCapitalize="off"
                        autoComplete="off"
                        disabled={pending}
                        inputMode="url"
                        onChange={(event) => {
                          setCallbackUrl(event.target.value);
                        }}
                        placeholder={t("iam.callbackUrlPlaceholder")}
                        ref={callbackRef}
                        spellCheck={false}
                        value={callbackUrl}
                      />
                    </FormField>
                  </>
                ),
              },
              { state: "todo", title: relogin.target ? t("relogin.stepDone") : t("stepAdded") },
            ]}
          />
        </>
      ) : (
        <>
          <FormField error={errors.startUrl} label={t("iam.startUrl")}>
            <Input
              maxLength={2048}
              autoCapitalize="off"
              autoComplete="url"
              disabled={pending}
              inputMode="url"
              onChange={(event) => {
                setStartUrl(event.target.value);
              }}
              placeholder={t("iam.startUrlPlaceholder")}
              ref={startUrlRef}
              spellCheck={false}
              value={startUrl}
            />
          </FormField>
          <RegionField
            disabled={pending}
            error={errors.region}
            inputRef={regionRef}
            onChange={setRegion}
            value={region}
          />
        </>
      )}
      <FlowError failure={failure} />
      <FlowFooter>
        <SubmitButton
          busy={pending}
          formId={formId}
          label={started ? t("completeSignIn") : t("startSignIn")}
        />
      </FlowFooter>
    </form>
  );
}
