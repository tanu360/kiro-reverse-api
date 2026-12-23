import { useQuery } from "@tanstack/react-query";
import { observeOverviewQuery } from "@/lib/api/observe";
import { statusQuery } from "@/lib/api/system";

export function useTotalsFailed(): boolean {
  const status = useQuery(statusQuery());
  const live = useQuery(observeOverviewQuery());
  return status.isError || live.isError;
}
