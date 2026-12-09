import { type FormEvent, type JSX, useRef, useState } from "react";
import { KiroLogo } from "@/components/shared/brand-logos";
import { Code } from "@/components/shared/code";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { importCredentials } from "@/lib/api/auth-flows";
import { fillNodes, useT } from "@/lib/i18n";
import {
  FlowError,
  type FlowFailure,
  FlowGuide,
  FormField,
  GuideLink,
  ProviderLogo,
  SubmitButton,
} from "../fields";
import { FlowFooter, useFlow, useFormId, useReportBusy } from "../flow-context";
import { useFocusAfter } from "../focus";
import { type CookieProvider, reloginCookieProvider } from "../lib/relogin-method";
import { useReloginFlow } from "../relogin";

/** Where Kiro's web dashboard displays the RefreshToken cookie. */
const KIRO_USAGE_URL = "https://app.kiro.dev/account/usage";

/** Kiro web cookie: the RefreshToken cookie of app.kiro.dev, a social sign-in. */
export function CookieFlow(): JSX.Element {
  const { t } = useT("add-account");
  const { sessions } = useFlow();
  const relogin = useReloginFlow();
  const formId = useFormId();
  const [provider, setProvider] = useState<CookieProvider>(() =>
    reloginCookieProvider(relogin.target),
  );
  const [refreshToken, setRefreshToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<FlowFailure | null>(null);
  const [pending, setPending] = useState(false);
  useReportBusy(pending);
  const focusAfter = useFocusAfter(pending);
  const tokenRef = useRef<HTMLTextAreaElement>(null);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    setFailure(null);
    const token = refreshToken.trim();
    if (!token) {
      setError(t("cookie.refreshTokenMissing"));
      focusAfter(tokenRef);
      return;
    }
    setError(null);
    const generation = sessions.generation;
    setPending(true);
    try {
      const res = await importCredentials({
        refreshToken: token,
        accessToken: "",
        clientId: "",
        clientSecret: "",
        authMethod: "social",
        provider,
        reloginAccountId: relogin.accountId,
      });
      if (!sessions.isCurrent(generation)) return;
      relogin.finish(res);
    } catch (caught) {
      if (sessions.isCurrent(generation) && !(await relogin.resolveMismatch(caught, setFailure))) {
        setFailure({ error: caught });
        focusAfter(tokenRef);
      }
    } finally {
      setPending(false);
    }
  };

  // The site's origin, where DevTools lists its cookies.
  const host = KIRO_USAGE_URL.replace(/^(https?:\/\/[^/]+).*$/, "$1");
  const items = [
    { value: "Google", label: t("cookie.google") },
    { value: "Github", label: t("cookie.github") },
  ];

  return (
    <form className="flex flex-col gap-4" id={formId} noValidate onSubmit={onSubmit}>
      <FlowGuide title={t("cookie.howToGet")}>
        <li>
          {fillNodes(t("cookie.step1"), {
            link: (
              <GuideLink href={KIRO_USAGE_URL} logo={<KiroLogo className="size-4" />}>
                {KIRO_USAGE_URL.replace(/^https:\/\//, "")}
              </GuideLink>
            ),
          })}
        </li>
        <li>{fillNodes(t("cookie.step2"), { host: <Code>{host}</Code> })}</li>
        <li>{fillNodes(t("cookie.step3"), { name: <Code>RefreshToken</Code> })}</li>
      </FlowGuide>
      <FormField label={t("cookie.provider")}>
        <Select
          disabled={pending}
          items={items}
          onValueChange={(value) => {
            if (value) setProvider(value as CookieProvider);
          }}
          value={provider}
        >
          <SelectTrigger>
            <SelectValue>
              {(value: string) => (
                <span className="flex min-w-0 items-center gap-2">
                  <ProviderLogo provider={value} />
                  <span className="truncate">
                    {items.find((item) => item.value === value)?.label}
                  </span>
                </span>
              )}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                <ProviderLogo provider={item.value} />
                {item.label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </FormField>
      <FormField error={error} label={t("cookie.refreshToken")}>
        <Textarea
          autoComplete="off"
          disabled={pending}
          onChange={(event) => setRefreshToken(event.target.value)}
          placeholder={t("cookie.refreshTokenPlaceholder")}
          ref={tokenRef}
          spellCheck={false}
          value={refreshToken}
          variant="mono"
        />
      </FormField>
      <FlowError failure={failure} />
      <FlowFooter>
        <SubmitButton
          busy={pending}
          formId={formId}
          label={relogin.target ? t("relogin.submit") : t("add")}
        />
      </FlowFooter>
    </form>
  );
}
