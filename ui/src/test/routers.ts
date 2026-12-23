import type { AnyRouter } from "@tanstack/react-router";
import { waitFor } from "@testing-library/react";
import { noop } from "@/lib/utils";

// A navigation outliving its test throws "window is not defined" and fails the run.
const active = new Set<AnyRouter>();

export function trackRouter(router: AnyRouter): void {
  active.add(router);
}

export async function settleRouters(): Promise<void> {
  for (const router of active) {
    await waitFor(() => {
      if (router.state.status !== "idle" || router.state.isLoading) {
        throw new Error("router still loading");
      }
    }).catch(noop);
  }
  active.clear();
}
