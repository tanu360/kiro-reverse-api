import { QueryClient } from "@tanstack/react-query";
import { isApiError } from "@/lib/api/errors";
import { subscribeSession } from "@/lib/auth/session";

function shouldRetry(failureCount: number, error: unknown): boolean {
  if (isApiError(error) && error.status >= 400 && error.status < 500) return false;
  return failureCount < 2;
}

function createAppQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: shouldRetry,
        refetchOnWindowFocus: true,
        staleTime: 5_000,
      },
      mutations: {
        retry: 0,
      },
    },
  });
}

export const queryClient: QueryClient = createAppQueryClient();

// Security: the previous session's data must not stay in the cache.
subscribeSession((session) => {
  if (!session) queryClient.clear();
});
