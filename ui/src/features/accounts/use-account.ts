import { useQuery, useQueryClient } from "@tanstack/react-query";
import { accountQuery, cachedAccount } from "@/lib/api/accounts";
import type { Account } from "@/lib/api/types";

/**
 * One account by id, for what stays open over a list (its detail sheet, a dialog): it stays when
 * a refetch or a filter takes its row off the page, and is undefined once the account is gone.
 * The row it was opened from shows at once.
 */
export function useAccount(id: string | undefined): Account | undefined {
  const queryClient = useQueryClient();
  const known = id === undefined ? undefined : cachedAccount(queryClient, id);
  const { data } = useQuery({
    ...accountQuery(id ?? ""),
    enabled: id !== undefined,
    initialData: known?.account,
    initialDataUpdatedAt: known?.updatedAt,
  });
  return data ?? undefined;
}
