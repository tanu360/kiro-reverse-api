import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { describe, expect, it, vi } from "vitest";
import type { Account } from "@/lib/api/types";
import { mockDb } from "@/lib/mocks/db";
import { apiUrl } from "@/lib/mocks/http";
import { mockServer } from "@/lib/mocks/node";
import { closestTo, present } from "@/test/dom";
import { renderApp } from "@/test/render";
import { unusableStatus } from "./duplicates-dialog";

vi.setConfig({ testTimeout: 15_000 });

const DANA = "dana.whitfield@northwind-labs.com";
const DANA_MASKED = "da***@no***.com";
const COPY_ID = "dana-copy";
const OTHER = "m.oyelaran@outlook.com";

function seeded(match: (account: Account) => boolean): Account {
  return present(mockDb.accounts.find(match), "seeded account");
}

function addDanaCopy(): Account {
  const dana = seeded((account) => account.email === DANA);
  mockDb.accounts.push({
    ...dana,
    id: COPY_ID,
    nickname: "Imported copy",
    lastRefresh: dana.lastRefresh - 3600,
    requestCount: 5,
  });
  return dana;
}

async function expectAnnounced(text: string): Promise<void> {
  const line = await screen.findByText(text);
  expect(line.closest('[data-slot="live-announcer"]')).not.toBeNull();
}

async function renderAccounts() {
  const view = await renderApp("/accounts");
  const table = await screen.findByRole("table", { name: "Accounts" });
  await within(table).findAllByText(DANA_MASKED);
  return view;
}

async function openReview(
  user: Awaited<ReturnType<typeof renderAccounts>>["user"],
  noticeTitle = "1 duplicate account",
) {
  const title = await screen.findByText(noticeTitle);
  const notice = closestTo(title, '[data-slot="alert"]');
  await user.click(within(notice).getByRole("button", { name: "Review" }));
  return screen.findByRole("dialog", { name: "Duplicate accounts" });
}

describe("Duplicate accounts", () => {
  it("hides the notice without duplicates", async () => {
    let checked = false;
    mockServer.use(
      http.get(apiUrl("/accounts/duplicates"), () => {
        checked = true;
        return undefined;
      }),
    );
    await renderAccounts();
    await waitFor(() => {
      expect(checked).toBe(true);
    });
    expect(screen.queryByText(/duplicate account/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Review" })).not.toBeInTheDocument();
  });

  it("shows the duplicate count and suggested keeper", async () => {
    addDanaCopy();
    const { user } = await renderAccounts();
    expect(await screen.findByText("1 duplicate account")).toBeInTheDocument();

    const dialog = await openReview(user);
    expect(within(dialog).getByText("Some Kiro users were added more than once.")).toBeVisible();
    expect(
      within(dialog).getByText(
        "Copies of one user share one set of credits, so the extra copies add no credits.",
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "For each user, choose the account to keep. Users you leave out of the merge stay as they are.",
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "Merge deletes the other copies and moves their requests and stats to the account you keep.",
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "A backup is saved first. Restoring it in Backups returns all accounts and settings to how they were before the merge, so later changes, such as refreshed tokens, are lost.",
      ),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/undo/i)).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Merge 1 copy" })).toBeEnabled();
    expect(
      within(dialog).getByRole("region", { name: "User 1 · added 2 times" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText("Matched by: same email with the same sign-in method"),
    ).toBeInTheDocument();
    const radios = within(dialog).getAllByRole("radio");
    expect(radios).toHaveLength(2);
    expect(radios[0]).toBeChecked();
    expect(radios[1]).not.toBeChecked();
    const cards = within(dialog).getAllByText(DANA_MASKED);
    expect(cards).toHaveLength(2);
    expect(within(dialog).getAllByText("Suggested to keep")).toHaveLength(1);
    expect(within(dialog).getByText(/Imported copy/)).toBeInTheDocument();
    expect(within(dialog).getByText(/5 requests/)).toBeInTheDocument();
  });

  it("merges with the chosen keeper", async () => {
    const dana = addDanaCopy();
    const bodies: unknown[] = [];
    mockServer.use(
      http.post(apiUrl("/accounts/duplicates/merge"), async ({ request }) => {
        bodies.push(await request.clone().json());
        return undefined;
      }),
    );
    const { user } = await renderAccounts();
    const dialog = await openReview(user);

    await user.click(within(dialog).getAllByRole("radio")[1]);
    await user.click(within(dialog).getByRole("button", { name: "Merge 1 copy" }));

    await expectAnnounced(
      "Merged the duplicates and deleted 1 extra copy. A backup was saved first.",
    );
    expect(bodies).toEqual([{ keepId: COPY_ID, ids: [dana.id, COPY_ID] }]);
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Duplicate accounts" })).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.queryByText("1 duplicate account")).not.toBeInTheDocument();
    });
    expect(mockDb.accounts.some((account) => account.id === dana.id)).toBe(false);
  });

  it("merges only the groups left switched on", async () => {
    const dana = addDanaCopy();
    const other = seeded((account) => account.email === OTHER);
    mockDb.accounts.push({ ...other, id: "other-copy", lastRefresh: other.lastRefresh - 3600 });
    const bodies: unknown[] = [];
    mockServer.use(
      http.post(apiUrl("/accounts/duplicates/merge"), async ({ request }) => {
        bodies.push(await request.clone().json());
        return undefined;
      }),
    );
    const { user } = await renderAccounts();
    const title = await screen.findByText("2 duplicate accounts");
    const notice = closestTo(title, '[data-slot="alert"]');
    await user.click(within(notice).getByRole("button", { name: "Review" }));
    const dialog = await screen.findByRole("dialog", { name: "Duplicate accounts" });

    const switches = within(dialog).getAllByRole("switch", { name: "Include in merge" });
    expect(switches).toHaveLength(2);
    for (const toggle of switches) expect(toggle).toBeChecked();
    const otherGroup = within(dialog).getByRole("region", { name: "User 2 · added 2 times" });
    expect(within(dialog).getByRole("button", { name: "Merge 2 copies" })).toBeEnabled();

    await user.click(switches[1]);
    for (const radio of within(otherGroup).getAllByRole("radio")) {
      expect(radio).toHaveAttribute("aria-disabled", "true");
    }
    expect(within(dialog).getByRole("button", { name: "Merge 1 copy" })).toBeEnabled();
    await user.click(switches[0]);
    expect(within(dialog).getByRole("button", { name: "Merge" })).toBeDisabled();
    await user.click(switches[0]);
    await user.click(within(dialog).getByRole("button", { name: "Merge 1 copy" }));

    await expectAnnounced(
      "Merged the duplicates and deleted 1 extra copy. A backup was saved first.",
    );
    expect(bodies).toEqual([{ keepId: dana.id, ids: [dana.id, COPY_ID] }]);
    expect(mockDb.accounts.some((account) => account.id === "other-copy")).toBe(true);
    expect(await screen.findByText("1 duplicate account")).toBeInTheDocument();
  });

  it("names why a copy cannot serve requests instead of a vague warning", async () => {
    const dana = addDanaCopy();
    const copy = seeded((account) => account.id === COPY_ID);
    copy.enabled = false;
    copy.lastRefresh = dana.lastRefresh + 60;
    const { user } = await renderAccounts();
    const dialog = await openReview(user);
    const cards = within(dialog).getAllByRole("radio");
    expect(cards[0]).toBeChecked();
    expect(within(dialog).getByText("Disabled")).toBeInTheDocument();
    expect(within(dialog).queryByText("Needs attention")).not.toBeInTheDocument();
  });

  it("shows a copy's status with the accounts list's own pill", async () => {
    const dana = addDanaCopy();
    const copy = seeded((account) => account.id === COPY_ID);
    copy.enabled = false;
    mockDb.accounts.push({ ...dana, id: "dana-banned", banStatus: "BANNED", banReason: "" });
    const { user } = await renderAccounts();
    const table = screen.getByRole("table", { name: "Accounts" });
    const dialog = await openReview(user, "2 duplicate accounts");

    for (const status of ["disabled", "banned"]) {
      const listPill = table.querySelector<HTMLElement>(`[data-status="${status}"]`);
      const dialogPill = dialog.querySelector<HTMLElement>(`[data-status="${status}"]`);
      expect(listPill).not.toBeNull();
      expect(dialogPill).not.toBeNull();
      expect(dialogPill?.className).toBe(listPill?.className);
      expect(dialogPill?.textContent).toBe(listPill?.textContent);
      expect(dialogPill?.querySelector("svg")?.innerHTML).toBe(
        listPill?.querySelector("svg")?.innerHTML,
      );
    }
    expect(dialog.querySelector('[data-status="banned"]')?.className).toContain("--pill-error-bg");
    expect(dialog.querySelector('[data-status="disabled"]')?.className).toContain(
      "--pill-neutral-bg",
    );
  });

  it("maps every unhealthy copy to the status the accounts list shows", () => {
    const base = {
      id: "a",
      email: "",
      nickname: "",
      authMethod: "social",
      provider: "Google",
      region: "us-east-1",
      enabled: true,
      healthy: false,
      banStatus: "",
      banReason: "",
      silent: false,
      lastRefresh: 0,
      expiresAt: 0,
      lastUsed: 0,
      requestCount: 0,
      errorCount: 0,
    };
    expect(unusableStatus({ ...base, healthy: true })).toBeNull();
    expect(unusableStatus({ ...base, banStatus: "BANNED" })).toBe("banned");
    expect(
      unusableStatus({
        ...base,
        banStatus: "BANNED",
        banReason: "AWS temporarily suspended - unusual user activity detected",
      }),
    ).toBe("suspended");
    expect(unusableStatus({ ...base, banStatus: "DISABLED" })).toBe("disabled");
    expect(unusableStatus({ ...base, enabled: false })).toBe("disabled");
    expect(unusableStatus({ ...base, silent: true })).toBe("disabled");
    expect(unusableStatus(base)).toBe("noToken");
  });

  it("shows the changed-group error", async () => {
    addDanaCopy();
    mockServer.use(
      http.post(apiUrl("/accounts/duplicates/merge"), () =>
        HttpResponse.json(
          { error: "These accounts are no longer duplicates", code: "duplicates_changed" },
          { status: 409 },
        ),
      ),
    );
    const { user } = await renderAccounts();
    const dialog = await openReview(user);
    await user.click(within(dialog).getByRole("button", { name: "Merge 1 copy" }));

    const notice = await within(dialog).findByRole("alert");
    expect(notice).toHaveTextContent(
      "These accounts are no longer duplicates. Review the duplicates again.",
    );
    expect(within(dialog).getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("dialog", { name: "Duplicate accounts" })).toBeInTheDocument();
    expect(mockDb.accounts.some((account) => account.id === COPY_ID)).toBe(true);

    await user.click(within(notice).getByRole("button", { name: "Close" }));
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Merge 1 copy" })).toHaveFocus();
  });
});
