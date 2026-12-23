import { CircleCheckIcon, ScanSearchIcon, UserSwitchIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { type JSX, useRef, useState } from "react";
import { ActionError } from "@/components/shared/action-error";
import { ChoiceCard } from "@/components/shared/choice-card";
import { PropertyList, PropertyRow } from "@/components/shared/property-list";
import { SectionCard } from "@/components/shared/section-card";
import { SETTINGS_ROW_X } from "@/components/shared/settings-rows";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Radio, RadioGroup } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { announce } from "@/lib/announce";
import { getAccountProfiles, setAccountProfile } from "@/lib/api/accounts";
import { errorMessage } from "@/lib/api/server-errors";
import { upstreamQuery } from "@/lib/api/settings";
import type { Account, AccountProfilesResponse } from "@/lib/api/types";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { supportsKiroProfiles } from "../account-model";
import { useInvalidateAccounts } from "../use-account-actions";
import { RegionValue } from "./region-value";

function defaultArn(result: AccountProfilesResponse): string {
  return (result.profiles.find((profile) => profile.current) ?? result.profiles.at(0))?.arn ?? "";
}

export function ProfileSection({ account }: { account: Account }): JSX.Element {
  const { t } = useT("accounts");
  const apiRegion = useQuery(upstreamQuery()).data?.apiRegion;
  const supported = supportsKiroProfiles(account);
  const invalidate = useInvalidateAccounts();
  const [selectedArn, setSelectedArn] = useState("");
  const loadRef = useRef<HTMLButtonElement | null>(null);
  const pinRef = useRef<HTMLButtonElement | null>(null);
  const unpinRef = useRef<HTMLButtonElement | null>(null);

  const load = useMutation({
    mutationFn: () => getAccountProfiles(account.id),
    onMutate: () => {
      if (pin.isError) pin.reset();
    },
    onSuccess: (result) => {
      setSelectedArn(defaultArn(result));
    },
  });

  const pin = useMutation({
    mutationFn: (profileArn: string) => setAccountProfile(account.id, profileArn),
    onSuccess: (result) => {
      announce(
        result.pinned
          ? t("detail.profilePinnedTo", { region: result.region })
          : t("detail.profileAutoRestored"),
      );
      load.reset();
      requestAnimationFrame(() => {
        const active = document.activeElement;
        if (!active || active === document.body) loadRef.current?.focus();
      });
      return invalidate();
    },
  });

  const pinButton = () => (pin.variables === "" ? unpinRef.current : pinRef.current);

  const result = load.data;
  const choices = result && result.profiles.length > 0 ? result : null;
  return (
    <SectionCard
      actions={
        <Button
          disabled={!supported}
          loading={load.isPending}
          onClick={() => {
            load.mutate();
          }}
          ref={loadRef}
          size="sm"
          variant="secondary"
        >
          <HugeiconsIcon icon={ScanSearchIcon} aria-hidden="true" />
          {t("detail.profileLoad")}
        </Button>
      }
      description={supported ? t("detail.profileHint") : t("detail.profileUnsupported")}
      footer={
        account.profileArnPinned || choices ? (
          <div className="ms-auto flex flex-wrap items-center gap-2">
            {account.profileArnPinned ? (
              <Button
                disabled={pin.isPending && pin.variables !== ""}
                loading={pin.isPending && pin.variables === ""}
                onClick={() => {
                  pin.mutate("");
                }}
                ref={unpinRef}
                size="sm"
                variant="secondary"
              >
                {t("detail.profileUnpin")}
              </Button>
            ) : null}
            {choices ? (
              <Button
                disabled={(pin.isPending && pin.variables === "") || !selectedArn}
                loading={pin.isPending && pin.variables !== ""}
                loadingText={t("detail.profileSaving")}
                onClick={() => {
                  pin.mutate(selectedArn);
                }}
                ref={pinRef}
                size="sm"
              >
                {t("detail.profileUse")}
              </Button>
            ) : null}
          </div>
        ) : undefined
      }
      icon={UserSwitchIcon}
      slim
      title={t("detail.profile")}
    >
      <div className="min-w-0">
        <PropertyList>
          <PropertyRow
            label={t("detail.profileRegion")}
            value={
              <RegionValue
                note={apiRegion ? t("detail.regionApiOverride", { region: apiRegion }) : undefined}
                region={account.activeRegion || "us-east-1"}
              />
            }
          />
          <PropertyRow
            label={t("detail.profileMode")}
            value={account.profileArnPinned ? t("detail.profilePinned") : t("detail.profileAuto")}
          />
        </PropertyList>
        <div
          aria-live="polite"
          className={cn(SETTINGS_ROW_X, "border-border-subtle not-empty:border-t not-empty:pb-4")}
        >
          {load.isPending ? (
            <p className="mt-4 flex items-center gap-2 text-muted-foreground text-sm">
              <Spinner aria-hidden="true" className="size-4" />
              {t("detail.profileLoading")}
            </p>
          ) : load.isError ? (
            <p className="mt-4 text-destructive-foreground text-sm" role="alert">
              {t("detail.loadFailed", { reason: errorMessage(load.error, t) })}
            </p>
          ) : result?.profiles.length === 0 ? (
            <p className="mt-4 text-muted-foreground text-sm">{t("detail.profileNone")}</p>
          ) : result ? (
            <RadioGroup
              aria-label={t("detail.profileList")}
              className="mt-4 gap-2"
              onValueChange={(value) => {
                setSelectedArn(String(value));
                if (pin.isError) pin.reset();
              }}
              value={selectedArn}
            >
              {result.profiles.map((profile) => (
                <ChoiceCard
                  control={(id) => <Radio id={id} value={profile.arn} />}
                  description={profile.region}
                  key={profile.arn}
                  title={
                    <span className="flex min-w-0 flex-wrap items-center gap-2">
                      {profile.name ? (
                        <span className="min-w-0 wrap-anywhere">{profile.name}</span>
                      ) : (
                        <span className="min-w-0 wrap-anywhere font-mono text-meta">
                          {profile.arn}
                        </span>
                      )}
                      {profile.current ? (
                        <Badge icon={CircleCheckIcon} size="sm" tone="success">
                          {t("detail.profileCurrent")}
                        </Badge>
                      ) : null}
                    </span>
                  }
                >
                  {profile.name ? (
                    <span className="wrap-anywhere font-mono text-meta text-muted-foreground">
                      {profile.arn}
                    </span>
                  ) : null}
                </ChoiceCard>
              ))}
            </RadioGroup>
          ) : null}
          {pin.isError ? (
            <ActionError
              className="mt-4"
              error={pin.error}
              onDismiss={() => {
                pinButton()?.focus();
                pin.reset();
              }}
              onRetry={() => {
                pinButton()?.focus();
                pin.mutate(pin.variables);
              }}
            />
          ) : null}
        </div>
      </div>
    </SectionCard>
  );
}
