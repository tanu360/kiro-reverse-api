import { type JSX, lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
  ResponsiveSheet,
  ResponsiveSheetDescription,
  ResponsiveSheetHeader,
  ResponsiveSheetPanel,
  ResponsiveSheetTitle,
} from "@/components/shared/responsive-sheet";
import { TruncatedText } from "@/components/shared/truncated-text";
import { serverDataText } from "@/lib/api/server-errors";
import { useT } from "@/lib/i18n";
import { useDisplayEmail } from "@/lib/privacy";
import { LiveStatusPill } from "./account-activity";
import { AuthAvatar, accountMeta } from "./account-cells";
import {
  type AccountFailure,
  AccountFailureNotice,
  AccountFailureProvider,
  useAccountFailurePlace,
} from "./account-failure";
import { creditLimitReason, isApiKeyAccount, isHeld, supportsKiroProfiles } from "./account-model";
import { AccountSheetActions } from "./account-row-actions";
import { AccountSection } from "./detail/account-section";
import { ModelsSection } from "./detail/models-section";
import { OverageSection } from "./detail/overage-section";
import { ProfileSection } from "./detail/profile-section";
import { StatisticsSection } from "./detail/usage-sections";
import { ReloginProvider } from "./relogin-context";
import { TestAccountDialog } from "./test-account-dialog";
import { useAccount } from "./use-account";

const NO_FALLBACK = () => null;

// Lazy so pages that only open this sheet do not load the add-account code.
const AddAccountDialog = lazy(() =>
  import("@/features/add-account/add-account-dialog").then((module) => ({
    default: module.AddAccountDialog,
  })),
);

export function AccountDetailSheet({
  accountId,
  open,
  onOpenChange,
}: {
  accountId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}): JSX.Element {
  const { t, lang } = useT("accounts");
  const displayEmail = useDisplayEmail();
  const account = useAccount(accountId);
  const meta = account ? accountMeta(account, t) : "";
  const [test, setTest] = useState<{ open: boolean; session: number } | null>(null);
  const [relogin, setRelogin] = useState<{ open: boolean; session: number } | null>(null);
  const openRelogin = useCallback(() => {
    setRelogin((current) => ({ open: true, session: (current?.session ?? 0) + 1 }));
  }, []);
  const [failure, setFailure] = useState<AccountFailure | null>(null);
  const parent = useAccountFailurePlace();
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
  }, [open]);
  const report = useCallback(
    (next: AccountFailure | null) => {
      if (!next) parent?.report(null);
      else if (parent && !openRef.current) {
        parent.report(next);
        return;
      }
      setFailure(next);
    },
    [parent],
  );
  const fallbackFocus = parent?.fallbackFocus ?? NO_FALLBACK;
  const showProfile =
    account !== undefined &&
    !isApiKeyAccount(account) &&
    (supportsKiroProfiles(account) || account.profileArnPinned);

  return (
    <ReloginProvider onRelogin={openRelogin}>
      <AccountFailureProvider fallbackFocus={fallbackFocus} report={report}>
        <ResponsiveSheet onOpenChange={onOpenChange} open={open && account !== undefined}>
          <ResponsiveSheetHeader className={account ? "gap-4" : undefined}>
            {account ? (
              <>
                <div className="flex items-start gap-3">
                  <AuthAvatar account={account} className="mt-1" />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <ResponsiveSheetTitle className="min-w-0">
                      <TruncatedText>{displayEmail(account.email, account.id)}</TruncatedText>
                    </ResponsiveSheetTitle>
                    <div className="flex min-w-0 items-center gap-2">
                      <LiveStatusPill account={account} plain size="sm" />
                      {meta ? (
                        <ResponsiveSheetDescription className="min-w-0">
                          <TruncatedText>{meta}</TruncatedText>
                        </ResponsiveSheetDescription>
                      ) : null}
                    </div>
                    {account.banReason && isHeld(account) ? (
                      <p className="text-meta text-muted-foreground">
                        {serverDataText(account.banReason, t)}
                      </p>
                    ) : account.creditLimitHit ? (
                      <p className="text-meta text-muted-foreground">
                        {creditLimitReason(account, t, lang)}
                      </p>
                    ) : null}
                  </div>
                </div>
                <AccountSheetActions
                  account={account}
                  className="-me-8 max-sm:me-0"
                  onTest={() => {
                    setTest((current) => ({ open: true, session: (current?.session ?? 0) + 1 }));
                  }}
                />
                {failure ? (
                  <div className="-me-8 max-sm:me-0">
                    <AccountFailureNotice
                      failure={failure}
                      fallbackFocus={fallbackFocus}
                      report={setFailure}
                    />
                  </div>
                ) : null}
              </>
            ) : (
              <ResponsiveSheetTitle>{t("detail.title")}</ResponsiveSheetTitle>
            )}
          </ResponsiveSheetHeader>
          <ResponsiveSheetPanel className="flex flex-col gap-4">
            {account ? (
              <>
                <StatisticsSection account={account} />
                <AccountSection account={account} />
                <OverageSection account={account} />
                {showProfile ? <ProfileSection account={account} /> : null}
                <ModelsSection accountId={account.id} />
              </>
            ) : null}
          </ResponsiveSheetPanel>
        </ResponsiveSheet>
      </AccountFailureProvider>
      {test && account ? (
        <TestAccountDialog
          account={account}
          key={`test-${String(test.session)}`}
          onOpenChange={(next) => {
            setTest((current) => (current ? { ...current, open: next } : null));
          }}
          open={test.open}
        />
      ) : null}
      {relogin && account ? (
        <Suspense fallback={null}>
          <AddAccountDialog
            key={`relogin-${String(relogin.session)}`}
            onOpenChange={(next) => {
              setRelogin((current) => (current ? { ...current, open: next } : null));
            }}
            open={relogin.open}
            relogin={account}
          />
        </Suspense>
      ) : null}
    </ReloginProvider>
  );
}
