import { useIsFetching, useQuery, useQueryClient } from "@tanstack/react-query";
import { type JSX, useState } from "react";
import { ErrorState } from "@/components/shared/error-state";
import { Card } from "@/components/ui/card";
import { ClientSnippetsCard } from "@/features/api/client-snippets";
import { EndpointsCard } from "@/features/api/endpoints-card";
import { queryKeys } from "@/lib/api/query-keys";
import { signOutUser, userKeyQuery } from "@/lib/api/user-panel";
import { useT } from "@/lib/i18n";
import { KeyHeading, KeyNotice } from "./key-overview";
import { useRerenderAtExpiry } from "./key-status";
import { RecentRequestsCard } from "./recent-requests-card";
import { UsageSection } from "./usage-section";
import { UserShell } from "./user-shell";

// Do not navigate here: useUserSessionRedirects already does, and /user/login got pushed twice.
function useUserSignOut(): { signOut: () => Promise<void>; signingOut: boolean } {
  const [signingOut, setSigningOut] = useState(false);
  return {
    signingOut,
    signOut: async () => {
      setSigningOut(true);
      await signOutUser();
    },
  };
}

function PanelHeading(): JSX.Element {
  const queryClient = useQueryClient();
  const key = useQuery(userKeyQuery());
  const refreshing =
    useIsFetching({
      queryKey: queryKeys.userPanel.all,
      predicate: (query) => query.state.data !== undefined,
    }) > 0;
  return (
    <KeyHeading
      apiKey={key.data}
      failed={key.isError}
      fetching={refreshing}
      // Active queries only: each usage build spends the key's budget of 20 a minute.
      onRefresh={() =>
        void queryClient.refetchQueries({ queryKey: queryKeys.userPanel.all, type: "active" })
      }
    />
  );
}

export function UserPanelPage(): JSX.Element {
  const { t } = useT("user-panel");
  const key = useQuery(userKeyQuery());
  const { signOut, signingOut } = useUserSignOut();
  const apiKey = key.data;
  useRerenderAtExpiry(apiKey?.expiresAt ?? 0);

  return (
    <UserShell onSignOut={() => void signOut()} signingOut={signingOut}>
      <PanelHeading />
      {key.isError && !apiKey ? (
        <Card>
          <ErrorState
            error={key.error}
            onRetry={() => void key.refetch()}
            retrying={key.isFetching}
            title={t("loadFailed")}
          />
        </Card>
      ) : (
        <>
          {apiKey ? <KeyNotice apiKey={apiKey} /> : null}
          <UsageSection apiKey={apiKey} />
          <RecentRequestsCard />
          <div className="grid min-w-0 grid-cols-1 gap-4 md:gap-6 xl:grid-cols-2">
            <EndpointsCard requireApiKey={apiKey?.keysRequired ?? true} />
            <ClientSnippetsCard
              model={apiKey?.allowedModels[0]}
              requireApiKey={apiKey?.keysRequired ?? true}
            />
          </div>
        </>
      )}
    </UserShell>
  );
}
