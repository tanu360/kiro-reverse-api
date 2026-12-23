import { screen, waitFor, within } from "@testing-library/react";
import { http } from "msw";
import { describe, expect, it } from "vitest";
import type { Account } from "@/lib/api/types";
import { mockDb } from "@/lib/mocks/db";
import { apiUrl } from "@/lib/mocks/http";
import { mockServer } from "@/lib/mocks/node";
import { noop } from "@/lib/utils";
import { renderWithProviders } from "@/test/render";
import { AccountDetailSheet } from "../account-detail-sheet";

function dana(): Account {
  const account = mockDb.accounts.find((a) => a.email.startsWith("dana."));
  if (!account) throw new Error("fixture missing");
  return account;
}

async function openSheet(account: Account) {
  const view = renderWithProviders(
    <AccountDetailSheet accountId={account.id} onOpenChange={noop} open />,
  );
  const sheet = await screen.findByRole("dialog");
  await within(sheet).findByRole("region", { name: "Account" });
  return { ...view, sheet };
}

describe("CreditLimitRow", () => {
  it("reads No limit until one is set, then saves the number", async () => {
    const puts: unknown[] = [];
    mockServer.use(
      http.put(apiUrl("/accounts/:id"), async ({ request }) => {
        puts.push(await request.clone().json());
        return undefined;
      }),
    );
    const { user, sheet } = await openSheet(dana());
    expect(within(sheet).getByText("No limit")).toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: "Edit Credit limit" }));
    const input = await within(sheet).findByRole("textbox", { name: "Credit limit" });
    expect(input).toHaveValue("");
    await user.type(input, "250.5{Enter}");
    await waitFor(() => {
      expect(puts).toEqual([{ creditLimit: 250.5 }]);
    });
    expect(await within(sheet).findByText("250.5")).toBeInTheDocument();
  });

  it("lifts the limit with an empty field", async () => {
    const account = dana();
    account.creditLimit = 90;
    const { user, sheet } = await openSheet(account);
    await user.click(within(sheet).getByRole("button", { name: "Edit Credit limit" }));
    const input = await within(sheet).findByRole("textbox", { name: "Credit limit" });
    await user.clear(input);
    await user.type(input, "{Enter}");
    expect(await within(sheet).findByText("No limit")).toBeInTheDocument();
    expect(account.creditLimit).toBe(0);
  });

  it("says why an account at its limit gets no requests", async () => {
    const account = dana();
    account.creditLimit = 90;
    account.creditLimitHit = true;
    const { sheet } = await openSheet(account);
    expect(within(sheet).getByText("At credit limit")).toBeInTheDocument();
    expect(within(sheet).getByText(/^Reached its credit limit of 90\./)).toBeInTheDocument();
  });
});
