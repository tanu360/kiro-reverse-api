import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { markSignInReason } from "@/features/auth/sign-in-reason";
import { subscribeUserSession } from "@/lib/auth/user-session";

export function useUserSessionRedirects(): void {
  const router = useRouter();

  useEffect(
    () =>
      subscribeUserSession((_token, reason) => {
        if (reason === "expired") {
          markSignInReason("user", "expired");
          void router.navigate({ to: "/user/login", replace: true });
          return;
        }
        if (reason === "signed-out") void router.navigate({ to: "/user/login", replace: true });
      }),
    [router],
  );
}
