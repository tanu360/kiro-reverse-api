import { useBlocker } from "@tanstack/react-router";
import { type ConfirmOptions, useConfirm } from "@/components/shared/confirm-dialog";
import { isAuthenticated } from "@/lib/auth/session";

const SESSION_EXIT = /\/(login|setup)\/?$/;

// Never block after the session ends: sign-out and restore must reach the sign-in page.
export function useDraftGuard(dirty: boolean, { message }: { message: ConfirmOptions }): void {
  const confirm = useConfirm();
  useBlocker({
    disabled: !dirty,
    enableBeforeUnload: () => dirty && isAuthenticated(),
    shouldBlockFn: async ({ current, next }) => {
      if (current.pathname === next.pathname) return false;
      if (SESSION_EXIT.test(next.pathname) || !isAuthenticated()) return false;
      const discard = await confirm(message);
      return !discard;
    },
  });
}
