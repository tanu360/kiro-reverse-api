import { CircleCheckIcon, Clock01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type JSX, useEffect, useState } from "react";
import { AnimatedIcon } from "@/components/shared/animated-icon";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useT } from "@/lib/i18n";

type SignInPage = "admin" | "user";

type SignInReason = "expired" | "restored" | "restoredEnvPassword";

const reasons = new Map<SignInPage, SignInReason>();

export function markSignInReason(page: SignInPage, reason: SignInReason): void {
  reasons.set(page, reason);
}

export function useSignInReason(page: SignInPage): {
  reason: SignInReason | null;
  hide: () => void;
} {
  const [reason, setReason] = useState(() => reasons.get(page) ?? null);
  useEffect(() => {
    reasons.delete(page);
  }, [page]);
  return {
    reason,
    hide: () => {
      setReason(null);
    },
  };
}

export function SignInReasonNotice({
  reason,
}: {
  reason: SignInReason | null;
}): JSX.Element | null {
  const { t } = useT();
  if (reason === "restored" || reason === "restoredEnvPassword") {
    return (
      <Alert data-slot="sign-in-reason" variant="success">
        <HugeiconsIcon icon={CircleCheckIcon} aria-hidden="true" />
        <AlertDescription>
          {t(reason === "restoredEnvPassword" ? "backups:restoredEnvPassword" : "backups:restored")}
        </AlertDescription>
      </Alert>
    );
  }
  if (reason === "expired") {
    return (
      <Alert data-slot="sign-in-reason" variant="warning">
        <AnimatedIcon icon={Clock01Icon} aria-hidden="true" playOnMount />
        <AlertDescription>{t("errors:sessionExpired")}</AlertDescription>
      </Alert>
    );
  }
  return null;
}
