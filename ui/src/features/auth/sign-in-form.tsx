import { CircleXIcon, Clock01Icon, LogInIcon } from "@hugeicons/core-free-icons";
import { useNavigate } from "@tanstack/react-router";
import { type JSX, type SubmitEvent, useRef, useState } from "react";
import { AnimatedIcon } from "@/components/shared/animated-icon";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { isApiError } from "@/lib/api/errors";
import { errorMessage, serverErrorCode } from "@/lib/api/server-errors";
import { completeSignIn, getRememberPreference, signIn } from "@/lib/auth/session";
import { formatDuration } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { redirectTarget } from "@/routes/-search";
import { CodeField } from "./code-field";
import { PasswordField } from "./password-field";
import { retrySeconds, useRetryCountdown } from "./rate-limit";
import { SignInReasonNotice, useSignInReason } from "./sign-in-reason";

export function SignInForm({
  redirect,
  onSignedIn,
  defaultPassword,
}: {
  redirect?: string;
  onSignedIn?: () => void;
  defaultPassword?: string;
}): JSX.Element {
  const { t, lang } = useT("auth");
  const navigate = useNavigate();
  const [password, setPassword] = useState(defaultPassword ?? "");
  const [remember, setRemember] = useState(
    () => import.meta.env.VITE_MOCK === "1" || getRememberPreference(),
  );
  const [pending, setPending] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const retry = useRetryCountdown();
  const locked = retry.seconds > 0;
  const retryNotice = t("rateLimited", { time: formatDuration(retry.seconds, lang) });
  const [lockSeconds, setLockSeconds] = useState(0);
  const lockNotice = t("rateLimited", { time: formatDuration(lockSeconds, lang) });
  const inputRef = useRef<HTMLInputElement>(null);
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);
  const signInReason = useSignInReason("admin");

  const finish = async () => {
    setPassword("");
    const { to, search } = redirectTarget(redirect);
    try {
      // Stays pending until the page changes, so a second Enter cannot sign in twice.
      await navigate({ to, search: () => search });
    } finally {
      setPending(false);
    }
    onSignedIn?.();
  };

  const showSharedError = (error: unknown) => {
    if (isApiError(error) && error.status === 429) {
      const seconds = retrySeconds(error);
      setLockSeconds(seconds);
      retry.start(seconds);
    }
    // A gateway's 502/503/504 body is only status text: treat it as the proxy being unreachable.
    else if (
      isApiError(error) &&
      (error.status === 0 || (error.status >= 502 && error.status <= 504))
    )
      setFormError(t("connectError"));
    else setFormError(errorMessage(error, t));
  };

  const backToPassword = (notice?: string) => {
    setChallenge(null);
    setCode("");
    setRecovery(false);
    setFieldError(null);
    setFormError(notice ?? null);
  };

  const onSubmitCode = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || locked || !challenge) return;
    setFormError(null);
    const value = code.trim();
    if (!value) {
      setFieldError(recovery ? t("recoveryRequired") : t("codeRequired"));
      // FieldError is no live region: focus makes a screen reader read the error.
      codeRef.current?.focus();
      return;
    }
    setFieldError(null);
    setPending(true);
    try {
      await completeSignIn(
        challenge,
        recovery ? { recoveryCode: value } : { code: value },
        remember,
      );
    } catch (error) {
      setPending(false);
      const reason = serverErrorCode(error);
      if (reason === "totp_challenge_expired") {
        backToPassword(t("challengeExpired"));
        return;
      }
      if (isApiError(error) && error.status === 401) {
        setFieldError(
          reason === "totp_reused"
            ? t("codeReused")
            : recovery
              ? t("recoveryWrong")
              : t("codeWrong"),
        );
        codeRef.current?.focus();
        codeRef.current?.select();
        return;
      }
      showSharedError(error);
      return;
    }
    await finish();
  };

  // The default can arrive after mount (slow first-run fetch); never overwrite typed text.
  const [seenDefault, setSeenDefault] = useState(defaultPassword);
  if (defaultPassword !== seenDefault) {
    setSeenDefault(defaultPassword);
    if (defaultPassword && !password) setPassword(defaultPassword);
  }

  const onSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || locked) return;
    setFormError(null);
    signInReason.hide();
    if (!password) {
      setFieldError(t("passwordRequired"));
      inputRef.current?.focus();
      return;
    }
    setFieldError(null);
    setPending(true);
    let result: Awaited<ReturnType<typeof signIn>>;
    try {
      result = await signIn(password, remember);
    } catch (error) {
      setPending(false);
      if (isApiError(error) && error.status === 401) {
        setFieldError(t("error"));
        inputRef.current?.focus();
        inputRef.current?.select();
      } else showSharedError(error);
      return;
    }
    if (result.kind === "two-factor") {
      setPending(false);
      setPassword("");
      setChallenge(result.challenge);
      setCode("");
      return;
    }
    await finish();
  };

  if (challenge) {
    return (
      <form
        autoComplete="on"
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event) => void onSubmitCode(event)}
      >
        <p className="text-muted-foreground text-sm">
          {recovery ? t("recoveryPrompt") : t("codePrompt")}
        </p>
        <CodeField
          error={fieldError}
          key={recovery ? "recovery" : "code"}
          onChange={(next) => {
            setCode(next);
            if (fieldError) setFieldError(null);
          }}
          recovery={recovery}
          ref={codeRef}
          value={code}
        />
        <div aria-atomic="true" aria-live="polite" className="empty:-mb-4">
          {locked ? (
            <>
              <span className="sr-only">{lockNotice}</span>
              <Alert aria-hidden="true" variant="warning">
                <AnimatedIcon icon={Clock01Icon} aria-hidden="true" playOnMount />
                <AlertDescription className="tabular-nums">{retryNotice}</AlertDescription>
              </Alert>
            </>
          ) : null}
        </div>
        {formError ? (
          <Alert variant="error">
            <AnimatedIcon icon={CircleXIcon} aria-hidden="true" playOnMount />
            <AlertDescription>{formError}</AlertDescription>
          </Alert>
        ) : null}
        <Button
          aria-disabled={locked || undefined}
          className="w-full"
          loading={pending}
          loadingText={t("verifying")}
          size="lg"
          type="submit"
        >
          {pending ? null : <AnimatedIcon icon={LogInIcon} aria-hidden="true" />}
          {t("verify")}
        </Button>
        <div className="-mx-2.5 -mt-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 sm:-mx-3">
          <Button
            onClick={() => {
              setRecovery((current) => !current);
              setCode("");
              setFieldError(null);
            }}
            size="sm"
            type="button"
            variant="ghost"
          >
            {recovery ? t("useCode") : t("useRecovery")}
          </Button>
          <Button
            onClick={() => {
              backToPassword();
            }}
            size="sm"
            type="button"
            variant="ghost"
          >
            {t("backToPassword")}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form
      autoComplete="on"
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(event) => void onSubmit(event)}
    >
      {/* Lets password managers file the saved password under a user name. */}
      <input autoComplete="username" hidden name="username" readOnly value="admin" />
      <PasswordField
        error={fieldError}
        onChange={(next) => {
          setPassword(next);
          if (fieldError) setFieldError(null);
        }}
        ref={inputRef}
        value={password}
      />
      <Label className="-my-3 self-start" variant="option">
        <Checkbox
          checked={remember}
          onCheckedChange={(checked) => {
            setRemember(checked);
          }}
        />
        {t("remember")}
      </Label>
      {/* Always rendered, so the live region announces the notice. */}
      <div aria-atomic="true" aria-live="polite" className="empty:-mb-4">
        {locked ? (
          <>
            <span className="sr-only">{lockNotice}</span>
            <Alert aria-hidden="true" variant="warning">
              <AnimatedIcon icon={Clock01Icon} aria-hidden="true" playOnMount />
              <AlertDescription className="tabular-nums">{retryNotice}</AlertDescription>
            </Alert>
          </>
        ) : null}
      </div>
      {formError ? (
        <Alert variant="error">
          <AnimatedIcon icon={CircleXIcon} aria-hidden="true" playOnMount />
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      ) : (
        <SignInReasonNotice reason={signInReason.reason} />
      )}
      {/* aria-disabled, not disabled, keeps focus on the button during the rate limit. */}
      <Button
        aria-disabled={locked || undefined}
        className="w-full"
        loading={pending}
        loadingText={t("signingIn")}
        size="lg"
        type="submit"
      >
        {pending ? null : <AnimatedIcon icon={LogInIcon} aria-hidden="true" />}
        {t("submit")}
      </Button>
    </form>
  );
}
