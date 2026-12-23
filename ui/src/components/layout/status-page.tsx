import type { JSX, ReactNode } from "react";
import { AuthHeader, AuthLayout } from "@/features/auth/auth-layout";
import { useDocumentTitle } from "@/hooks/use-document-title";

export function StatusPage({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow?: string;
  title: string;
  description: ReactNode;
  children: ReactNode;
}): JSX.Element {
  useDocumentTitle(title);
  return (
    <AuthLayout showcase={false}>
      <AuthHeader description={description} eyebrow={eyebrow} title={title} />
      <div className="flex flex-col gap-3">{children}</div>
    </AuthLayout>
  );
}
