import { screen, waitFor, within } from "@testing-library/react";
import { http } from "msw";
import { AccountDetailSheet } from "@/features/accounts/account-detail-sheet";
import { isApiKeyAccount, supportsKiroProfiles } from "@/features/accounts/account-model";
import type { Account } from "@/lib/api/types";
import { mockDb } from "@/lib/mocks/db";
import { apiUrl } from "@/lib/mocks/http";
import { mockServer } from "@/lib/mocks/node";
import { noop } from "@/lib/utils";
import { renderWithProviders } from "@/test/render";

export function accountBy(predicate: (account: Account) => boolean): Account {
  const account = mockDb.accounts.find(predicate);
  if (!account) throw new Error("fixture missing");
  return account;
}

export const dana = () => accountBy((a) => a.email.startsWith("dana."));

export const apiKeyAccount = () => accountBy((a) => a.authMethod === "api_key");

export const notCapable = () => accountBy((a) => a.overageCapability === "NOT_OVERAGE_CAPABLE");

export const noProfiles = () =>
  accountBy((a) => !isApiKeyAccount(a) && !supportsKiroProfiles(a) && !a.profileArnPinned);

export function capture(method: "get" | "post" | "put", path: string): unknown[] {
  const bodies: unknown[] = [];
  mockServer.use(
    http[method](apiUrl(path), async ({ request }) => {
      bodies.push(method === "get" ? null : await request.clone().json());
      return undefined;
    }),
  );
  return bodies;
}

export async function openSheet(account: Account) {
  const view = renderWithProviders(
    <AccountDetailSheet accountId={account.id} onOpenChange={noop} open />,
  );
  const sheet = await screen.findByRole("dialog");
  await within(sheet).findByRole("region", { name: "Account" });
  return { ...view, sheet };
}

export function section(sheet: HTMLElement, title: string): HTMLElement {
  return within(sheet).getByRole("region", { name: title });
}

export function editingRow(sheet: HTMLElement): HTMLElement | null {
  return sheet.querySelector<HTMLElement>('[data-slot="inline-edit-row"][data-editing]');
}

export async function openEditor(
  sheet: HTMLElement,
  user: Awaited<ReturnType<typeof openSheet>>["user"],
  title: string,
): Promise<HTMLElement> {
  await user.click(within(sheet).getByRole("button", { name: `Edit ${title}` }));
  return waitFor(() => {
    const row = editingRow(sheet);
    if (!row) throw new Error("no row in edit view");
    return row;
  });
}
