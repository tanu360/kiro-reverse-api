import { CircleCheckIcon, Link01Icon, XIcon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import type { JSX } from "react";
import { CopyButton } from "@/components/shared/copy-button";
import { NoticeIconButton, NoticeLine } from "@/components/shared/notice-line";
import { tunnelQuery } from "@/lib/api/tunnel";
import { useT } from "@/lib/i18n";

// Prefer the public link: the admin's origin is often localhost, unreachable for key holders.
function useUserPanelUrl(): string {
  const { data: publicUrl } = useQuery({
    ...tunnelQuery(),
    select: (status) => (status.state === "running" ? status.url : undefined),
  });
  return `${publicUrl ?? window.location.origin}/user`;
}

function maskSecret(secret: string): string {
  return secret.length > 12 ? `${secret.slice(0, 6)}****${secret.slice(-4)}` : secret;
}

export function CreatedKeyPanel({
  apiKey,
  onDismiss,
}: {
  apiKey: string;
  onDismiss: () => void;
}): JSX.Element {
  const { t } = useT("api");
  const userPanel = useUserPanelUrl();
  return (
    <NoticeLine
      actions={
        <>
          <CopyButton
            label={t("created.copy")}
            size="icon-sm"
            value={apiKey}
            variant="tone-quiet"
          />
          <CopyButton
            icon={Link01Icon}
            label={t("created.copyUserPanel")}
            size="icon-sm"
            value={userPanel}
            variant="tone-quiet"
          />
          <NoticeIconButton icon={XIcon} label={t("created.dismiss")} onClick={onDismiss} />
        </>
      }
      data-testid="created-key-panel"
      icon={CircleCheckIcon}
      variant="success"
    >
      <span>
        {t("created.title")}{" "}
        <span className="whitespace-nowrap font-mono text-meta">{maskSecret(apiKey)}</span>
      </span>
    </NoticeLine>
  );
}
