import { CircleXIcon, Clock01Icon, LogInIcon } from "@hugeicons/core-free-icons";
import { useNavigate } from "@tanstack/react-router";
import { type JSX, type ReactNode, type SubmitEvent, useRef, useState } from "react";
import { AnimatedIcon } from "@/components/shared/animated-icon";
import { PasswordInput } from "@/components/shared/password-input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { AuthHeader, AuthLayout, AuthSwitchLink } from "@/features/auth/auth-layout";
import { retrySeconds, useRetryCountdown } from "@/features/auth/rate-limit";
import { SignInReasonNotice, useSignInReason } from "@/features/auth/sign-in-reason";
import { useFocusOnMount } from "@/hooks/use-focus-on-mount";
import { isApiError } from "@/lib/api/errors";
import { errorMessage, serverErrorCode } from "@/lib/api/server-errors";
import { signInWithKey } from "@/lib/api/user-panel";
import { getUserStaySignedIn } from "@/lib/auth/user-session";
import { formatDuration } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { MockDemoKeys } from "./mock-demo-keys";
import { userRedirectTarget } from "./redirect";

export function UserLoginPage({ redirect }: { redirect?: string }): JSX.Element {
  const { t } = useT("user-auth");
  return (
    <AuthLayout>
      <AuthHeader description={t("subtitle")} title={t("title")} />
      <UserSignInForm
        footer={<AuthSwitchLink label={t("adminLink")} prompt={t("adminPrompt")} to="/login" />}
        redirect={redirect}
      />
    </AuthLayout>
  );
}

function UserSignInForm({
  redirect,
  footer,
}: {
  redirect?: string;
  footer: ReactNode;
}): JSX.Element {
  const { t, lang } = useT("user-auth");
  const navigate = useNavigate();
  const [key, setKey] = useState("");
  const [remember, setRemember] = useState(getUserStaySignedIn);
  const [pending, setPending] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const retry = useRetryCountdown();
  const locked = retry.seconds > 0;
  const retryNotice = t("auth:rateLimited", { time: formatDuration(retry.seconds, lang) });
  const [lockSeconds, setLockSeconds] = useState(0);
  const lockNotice = t("auth:rateLimited", { time: formatDuration(lockSeconds, lang) });
  const inputRef = useRef<HTMLInputElement>(null);
  useFocusOnMount(inputRef);
  const signInReason = useSignInReason("user");

  const signIn = async (typed: string) => {
    if (pending || locked) return;
    setFormError(null);
    signInReason.hide();
    const value = typed.trim();
    if (!value) {
      setFieldError(t("errors:serverError.userKeyRequired"));
      // FieldError is no live region: focusing the field gets the error read out.
      inputRef.current?.focus();
      return;
    }
    setFieldError(null);
    setPending(true);
    try {
      await signInWithKey(value, remember);
    } catch (error) {
      setPending(false);
      const code = serverErrorCode(error);
      if (isApiError(error) && (error.status === 401 || code === "user_key_required")) {
        setFieldError(
          code === "user_key_required"
            ? t("errors:serverError.userKeyRequired")
            : t("errors:serverError.userKeyInvalid"),
        );
        inputRef.current?.focus();
        inputRef.current?.select();
      } else if (isApiError(error) && error.status === 429) {
        const seconds = retrySeconds(error);
        setLockSeconds(seconds);
        retry.start(seconds);
      } else if (
        isApiError(error) &&
        (error.status === 0 || (error.status >= 502 && error.status <= 504))
      ) {
        setFormError(t("auth:connectError"));
      } else {
        setFormError(errorMessage(error, t));
      }
      return;
    }
    setKey("");
    const { to, search } = userRedirectTarget(redirect);
    try {
      // Stay pending until the page changes, so a second Enter cannot sign in twice.
      await navigate({ to, search: () => search });
    } finally {
      setPending(false);
    }
  };
  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    void signIn(key);
  };
  const pickDemoKey = (demo: string) => {
    setKey(demo);
    void signIn(demo);
  };

  return (
    <>
      <form autoComplete="off" className="flex flex-col gap-4" noValidate onSubmit={onSubmit}>
        <Field className="w-full items-stretch" invalid={Boolean(fieldError)}>
          <FieldLabel className="sr-only">{t("key")}</FieldLabel>
          <PasswordInput
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            hideLabel={t("hideKey")}
            invalid={Boolean(fieldError)}
            lockIcon
            name="apiKey"
            onChange={(next) => {
              setKey(next);
              if (fieldError) setFieldError(null);
            }}
            placeholder={t("keyPlaceholder")}
            ref={inputRef}
            showLabel={t("showKey")}
            size="lg"
            value={key}
          />
          {fieldError ? <FieldError match>{fieldError}</FieldError> : null}
        </Field>
        <Label className="-my-3 self-start" variant="option">
          <Checkbox
            checked={remember}
            onCheckedChange={(checked) => {
              setRemember(checked);
            }}
          />
          {t("auth:remember")}
        </Label>
        {/* The live region must stay mounted, or the notice is not announced. */}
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
        <Button
          aria-disabled={locked || undefined}
          className="w-full"
          loading={pending}
          loadingText={t("auth:signingIn")}
          size="lg"
          type="submit"
        >
          {pending ? null : <AnimatedIcon icon={LogInIcon} aria-hidden="true" />}
          {t("auth:submit")}
        </Button>
      </form>
      {footer}
      <MockDemoKeys onPick={pickDemoKey} />
    </>
  );
}
