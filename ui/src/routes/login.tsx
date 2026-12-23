import { createFileRoute, isRedirect, redirect } from "@tanstack/react-router";
import type { JSX } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { AuthHeader, AuthLayout } from "@/features/auth/auth-layout";
import { LoginPage } from "@/features/auth/login-page";
import { useDocumentTitle } from "@/hooks/use-document-title";
import { firstRunQuery } from "@/lib/api/session";
import { isAuthenticated } from "@/lib/auth/session";
import { useT } from "@/lib/i18n";
import { redirectTarget, validateLoginSearch } from "./-search";

export const Route = createFileRoute("/login")({
  validateSearch: validateLoginSearch,
  beforeLoad: ({ search }) => {
    if (isAuthenticated()) {
      const { to, search: targetSearch } = redirectTarget(search.redirect);
      redirect({ throw: true, to, search: () => targetSearch });
    }
  },
  loaderDeps: ({ search }) => ({ redirect: search.redirect }),
  loader: async ({ context, deps }) => {
    try {
      const { password } = await context.queryClient.query(firstRunQuery());
      if (password) redirect({ throw: true, to: "/setup", search: { redirect: deps.redirect } });
    } catch (error) {
      if (isRedirect(error)) throw error;
    }
  },
  pendingMs: 200,
  pendingComponent: LoginPendingRoute,
  component: LoginPageRoute,
});

function LoginPageRoute(): JSX.Element {
  const { t } = useT();
  useDocumentTitle(t("shell.page.login"));
  return <LoginPage />;
}

function LoginPendingRoute(): JSX.Element {
  const { t } = useT();
  const { t: tAuth } = useT("auth");
  useDocumentTitle(t("shell.page.login"));
  return (
    <AuthLayout>
      <AuthHeader description={tAuth("subtitle")} title={tAuth("title")} />
      <div aria-busy="true" className="flex flex-col gap-4" role="status">
        <span className="sr-only">{t("state.loading")}</span>
        <Skeleton className="h-11 sm:h-10" />
        <Skeleton className="h-11 sm:h-10" />
        <div className="-mt-3 flex min-h-10 items-center">
          <Skeleton className="h-4 w-32" />
        </div>
      </div>
      <div aria-hidden="true" className="flex h-5 items-center justify-center">
        <Skeleton className="h-4 w-56" />
      </div>
    </AuthLayout>
  );
}
