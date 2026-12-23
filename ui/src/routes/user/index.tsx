import { createFileRoute, redirect } from "@tanstack/react-router";
import type { JSX } from "react";
import { useUserSessionRedirects } from "@/features/user-panel/use-user-session-redirects";
import { UserPanelPage } from "@/features/user-panel/user-panel-page";
import { useDocumentTitle } from "@/hooks/use-document-title";
import { isUserSignedIn, useUserToken } from "@/lib/auth/user-session";
import { useT } from "@/lib/i18n";

export const Route = createFileRoute("/user/")({
  beforeLoad: () => {
    if (!isUserSignedIn()) redirect({ throw: true, to: "/user/login", search: {} });
  },
  component: UserPanelRoute,
});

function UserPanelRoute(): JSX.Element | null {
  const { t } = useT("user-panel");
  useDocumentTitle(t("title"));
  useUserSessionRedirects();
  // Unmount at once so queries do not refetch without a token before the redirect lands.
  const token = useUserToken();
  if (!token) return null;
  // Keyed by token so no state from a previous key carries across.
  return <UserPanelPage key={token} />;
}
