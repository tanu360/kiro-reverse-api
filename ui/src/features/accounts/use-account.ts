import { useQuery, useQueryClient } from "@tanstack/react-query";
import { accountQuery, cachedAccount } from "@/lib/api/accounts";
import type { Account } from "@/lib/api/types";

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
