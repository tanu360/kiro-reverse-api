import { ArrowRight02Icon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import type { JSX, ReactNode } from "react";
import { LanguageSwitch } from "@/components/layout/language-switch";
import { ThemeSwitch } from "@/components/layout/theme-switch";
import { AnimatedIcon } from "@/components/shared/animated-icon";
import { AppIcon } from "@/components/shared/app-icon";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { fillNodes, useT } from "@/lib/i18n";
import { AuthShowcase } from "./auth-showcase";

export function AuthLayout({
  children,
  showcase = true,
}: {
  children: ReactNode;
  showcase?: boolean;
}): JSX.Element {
  return (
    <div className="flex min-h-svh bg-background surface-grain text-foreground lg:gap-3 lg:px-3 lg:py-6">
      <div className="grid min-w-0 flex-1 grid-rows-[1fr_auto_1fr]">
        <div className="row-start-1 flex items-center justify-between gap-2 self-start px-4 pt-4 sm:px-10 sm:pt-6 lg:pt-0">
          <LanguageSwitch variant="flag" />
          <ThemeSwitch />
        </div>
        <main className="row-start-2 px-4 py-12 sm:px-10" id="main">
          <div className="mx-auto flex w-full max-w-90 flex-col gap-8">{children}</div>
        </main>
        <footer className="row-start-3 flex flex-col items-center gap-2 self-end px-4 pb-4 sm:px-10 sm:pb-6 lg:pb-0">
          <Copyright />
          <Disclaimer />
        </footer>
      </div>
      {showcase ? <AuthShowcase /> : null}
    </div>
  );
}

function Copyright(): JSX.Element {
  const { t } = useT();
  const line = t("shell.copyright", { year: new Date().getFullYear() });
  const name = t("shell.appName");
  const at = line.lastIndexOf(name);
  return (
    <p className="text-center text-meta text-muted-foreground">
      {at < 0 ? (
        line
      ) : (
        <>
          {line.slice(0, at).trimEnd()}
          <span aria-hidden="true" className="mx-1.5">
            ·
          </span>
          <span>{name}</span>
          {line.slice(at + name.length)}
        </>
      )}
    </p>
  );
}

function Disclaimer(): JSX.Element {
  const { t } = useT("auth");
  return (
    <p className="text-balance text-center text-muted-foreground text-xs">{t("disclaimer")}</p>
  );
}

export function AuthSwitchLink({
  prompt,
  label,
  to,
}: {
  prompt: string;
  label: string;
  to: "/login" | "/user/login";
}): JSX.Element {
  return (
    <div className="flex flex-col gap-6">
      <Separator fade />
      <p className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center text-muted-foreground text-sm">
        {fillNodes(prompt, {
          link: (
            <Button render={<Link to={to} />} variant="link-action">
              {label}
              <AnimatedIcon icon={ArrowRight02Icon} aria-hidden="true" />
            </Button>
          ),
        })}
      </p>
    </div>
  );
}

export function AuthHeader({
  title,
  description,
  eyebrow,
}: {
  title: string;
  description: ReactNode;
  eyebrow?: string;
}): JSX.Element {
  return (
    <div className="flex flex-col items-center text-center">
      <AppIcon className="mb-6 size-16 shrink-0" size={64} />
      {eyebrow ? (
        <p className="mb-2 font-medium text-meta text-muted-foreground">{eyebrow}</p>
      ) : null}
      <h1 className="text-balance font-heading font-semibold text-2xl leading-tight sm:text-display">
        {title}
      </h1>
      <p className="mt-2.5 text-balance text-muted-foreground text-sm leading-relaxed">
        {description}
      </p>
    </div>
  );
}
