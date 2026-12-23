import { useCallback } from "react";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { announce } from "@/lib/announce";
import {
  confirmRelogin,
  discardRelogin,
  reloginMismatch,
  reloginOtherAccount,
} from "@/lib/api/relogin";
import type { Account, AddedAccountRef } from "@/lib/api/types";
import { useT } from "@/lib/i18n";
import { useDisplayEmail } from "@/lib/privacy";
import type { FlowFailure } from "./fields";
import { useFlow } from "./flow-context";
import { savedText } from "./result-text";

interface FinishedLogin {
  account: AddedAccountRef;
  identityVerified?: boolean;
}

interface ReloginFlow {
  target: Account | null;
  accountId: string | undefined;
  finish: (res: FinishedLogin, note?: string) => void;
  resolveMismatch: (error: unknown, fail: (failure: FlowFailure) => void) => Promise<boolean>;
}

export function useReloginFlow(): ReloginFlow {
  const { t } = useT("add-account");
  const display = useDisplayEmail();
  const confirm = useConfirm();
  const { relogin, finishAdd, setBusy, sessions } = useFlow();

  const finish = useCallback(
    (res: FinishedLogin, note?: string) => {
      const name = display(res.account.email, res.account.id);
      const result = relogin ? t("relogin.success", { name }) : savedText(t, res.account, name);
      const warnings = [
        note,
        relogin && res.identityVerified === false ? t("relogin.unverified") : undefined,
      ].filter((part): part is string => Boolean(part));
      if (warnings.length === 0) {
        announce(result);
        finishAdd([res.account]);
        return;
      }
      const warning = warnings.reduce(
        (first, second) => t("common:text.joinSentences", { first, second }),
        result,
      );
      finishAdd([res.account], { warning });
    },
    [display, finishAdd, relogin, t],
  );

  const resolveMismatch = useCallback(
    async (error: unknown, fail: (failure: FlowFailure) => void) => {
      if (!relogin) return false;
      const other = reloginOtherAccount(error);
      if (other) {
        const name = other.otherEmail
          ? display(other.otherEmail, other.otherAccountId)
          : t("relogin.unknownUser");
        const first = t("relogin.otherAccount", { name });
        fail({
          error,
          message: other.saved
            ? t("common:text.joinSentences", {
                first,
                second: t("relogin.otherAccountSaved", { name }),
              })
            : first,
        });
        return true;
      }
      const mismatch = reloginMismatch(error);
      if (!mismatch) return false;
      const generation = sessions.generation;
      setBusy(true);
      try {
        const unknown = t("relogin.unknownUser");
        const replace = await confirm({
          title: t("relogin.mismatchTitle"),
          description: t("relogin.mismatchBody", {
            current: mismatch.currentEmail ? display(mismatch.currentEmail) : unknown,
            incoming: mismatch.incomingEmail ? display(mismatch.incomingEmail) : unknown,
          }),
          confirmLabel: t("relogin.mismatchConfirm"),
          variant: "danger",
        });
        if (!replace) {
          void discardRelogin(relogin.id, mismatch.pendingId);
          announce(t("relogin.mismatchDeclined"));
          return true;
        }
        try {
          const res = await confirmRelogin(relogin.id, mismatch.pendingId);
          if (sessions.isCurrent(generation)) finish(res);
        } catch (caught) {
          if (sessions.isCurrent(generation)) fail({ error: caught });
        }
        return true;
      } finally {
        if (sessions.isCurrent(generation)) setBusy(false);
      }
    },
    [confirm, display, finish, relogin, sessions, setBusy, t],
  );

  return {
    target: relogin,
    accountId: relogin?.id,
    finish,
    resolveMismatch,
  };
}
