import { useEffect } from "react";
import { useT } from "@/lib/i18n";

export function useDocumentTitle(page: string | null | undefined): void {
  const { t } = useT();
  const title = page ? t("shell.documentTitle", { page }) : null;
  useEffect(() => {
    if (title) document.title = title;
  }, [title]);
}
