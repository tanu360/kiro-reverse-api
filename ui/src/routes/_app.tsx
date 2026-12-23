import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import type { JSX } from "react";
import { AppShell } from "@/components/layout/app-shell";
import { ChangePasswordNotice } from "@/features/auth/change-password-notice";
import { AccountHealNotices } from "@/features/settings/account-heal-notices";
import { isAuthenticated, useSession } from "@/lib/auth/session";
import { isUserSignedIn } from "@/lib/auth/user-session";
import { AdminEventsProvider } from "@/lib/events/admin-events";

export const Route = createFileRoute("/_app")({
  beforeLoad: ({ location }) => {
    if (!isAuthenticated()) {
      if (isUserSignedIn()) redirect({ throw: true, to: "/user" });
      redirect({
        throw: true,
        to: "/login",
        search: { redirect: location.pathname + location.searchStr },
      });
    }
  },
  component: AppLayout,
});

function AppLayout(): JSX.Element | null {
  // Unmount at once so queries do not refetch without a token before the redirect lands.
  const session = useSession();
  if (!session) return null;
  return (
    <AdminEventsProvider>
      <AppShell>
        <ChangePasswordNotice />
        <AccountHealNotices />
        <Outlet />
      </AppShell>
    </AdminEventsProvider>
  );
}
