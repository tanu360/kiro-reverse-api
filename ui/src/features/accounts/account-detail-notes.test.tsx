import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { apiUrl } from "@/lib/mocks/http";
import { mockServer } from "@/lib/mocks/node";
import { noop } from "@/lib/utils";
import { capture, dana, editingRow, openEditor, openSheet, section } from "@/test/account-detail";
import { renderWithProviders } from "@/test/render";
import { AccountDetailSheet } from "./account-detail-sheet";

describe("AccountDetailSheet notes and tags", () => {
  it("saves multi-line notes and comma-separated tags from the sheet", async () => {
    const puts = capture("put", "/accounts/:id");
    const account = dana();
    const { sheet, user } = await openSheet(account);

    let row = await openEditor(sheet, user, "Notes");
    const notes = within(row).getByRole("textbox", { name: "Notes" });
    await user.type(notes, "Owner: ops{Enter}rotate in May");
    expect(within(row).getByText("24 / 2,000 characters")).toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(puts).toEqual([{ notes: "Owner: ops\nrotate in May" }]);
    });
    await waitFor(() => {
      expect(editingRow(sheet)).toBeNull();
    });

    row = await openEditor(sheet, user, "Tags");
    await user.type(
      within(row).getByRole("textbox", { name: "Tags" }),
      "team-a, Backup ,TEAM-A{Enter}",
    );
    await waitFor(() => {
      expect(puts).toHaveLength(2);
    });
    expect(puts[1]).toEqual({ tags: ["team-a", "Backup"] });
    await waitFor(() => {
      expect(editingRow(sheet)).toBeNull();
    });
    const facts = section(sheet, "Account");
    expect(await within(facts).findByText("Backup")).toBeInTheDocument();
    expect(within(facts).getByText("team-a")).toBeInTheDocument();
  });

  it("refuses too many or too long tags and sends nothing", async () => {
    const puts = capture("put", "/accounts/:id");
    const { sheet, user } = await openSheet(dana());
    const row = await openEditor(sheet, user, "Tags");
    const input = within(row).getByRole("textbox", { name: "Tags" });
    await user.type(input, Array.from({ length: 11 }, (_, i) => `t${String(i)}`).join(","));
    await user.click(within(row).getByRole("button", { name: "Save" }));
    expect(await within(row).findByText("Use at most 10 tags.")).toBeInTheDocument();
    expect(input).toHaveAttribute("aria-invalid", "true");
    await user.clear(input);
    await user.type(input, "x".repeat(25));
    await user.click(within(row).getByRole("button", { name: "Save" }));
    expect(
      await within(row).findByText(`“${"x".repeat(25)}” is longer than 24 characters.`),
    ).toBeInTheDocument();
    expect(puts).toEqual([]);
  });

  it("masks emails in the notes under privacy mode, but edits the raw text", async () => {
    const account = dana();
    account.notes = "Owner: ops.team@example.com";
    account.tags = ["billing@example.com"];
    const view = renderWithProviders(
      <AccountDetailSheet accountId={account.id} onOpenChange={noop} open />,
      { privacy: true },
    );
    const sheet = await screen.findByRole("dialog");
    const facts = await within(sheet).findByRole("region", { name: "Account" });
    expect(within(facts).getByText("Owner: op***@ex***.com")).toBeInTheDocument();
    expect(within(facts).getByText("bi***@ex***.com")).toBeInTheDocument();
    expect(facts).not.toHaveTextContent("ops.team@example.com");

    const row = await openEditor(sheet, view.user, "Notes");
    expect(within(row).getByRole("textbox", { name: "Notes" })).toHaveValue(
      "Owner: ops.team@example.com",
    );
  });

  it("shows the notes as written with privacy off", async () => {
    const account = dana();
    account.notes = "Owner: ops.team@example.com";
    renderWithProviders(<AccountDetailSheet accountId={account.id} onOpenChange={noop} open />, {
      privacy: false,
    });
    const sheet = await screen.findByRole("dialog");
    const facts = await within(sheet).findByRole("region", { name: "Account" });
    expect(within(facts).getByText("Owner: ops.team@example.com")).toBeInTheDocument();
  });

  it("keeps a failed save under the field, and drops it on Cancel", async () => {
    mockServer.use(
      http.put(apiUrl("/accounts/:id"), () =>
        HttpResponse.json({ error: "boom" }, { status: 500 }),
      ),
    );
    const { sheet, user } = await openSheet(dana());
    const row = await openEditor(sheet, user, "Weight");
    const input = within(row).getByRole("textbox", { name: "Weight" });
    await user.clear(input);
    await user.type(input, "4{Enter}");
    const notice = await within(row).findByRole("alert");
    expect(notice).toHaveTextContent("boom");
    expect(notice.closest("form")).toBeNull();
    expect(notice.closest("dd")).toHaveClass("col-span-full");
    expect(input).toHaveValue("4");
    await user.click(within(row).getByRole("button", { name: "Cancel" }));
    const again = await openEditor(sheet, user, "Weight");
    expect(within(again).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says a failed token refresh under the sheet's actions", async () => {
    mockServer.use(
      http.post(apiUrl("/accounts/:id/refresh"), () =>
        HttpResponse.json({ error: "boom" }, { status: 500 }),
      ),
    );
    const { sheet, user } = await openSheet(dana());
    const refresh = within(sheet).getByRole("button", { name: "Refresh usage" });
    await user.click(refresh);
    const notice = await within(sheet).findByRole("alert");
    expect(notice).toHaveTextContent("boom");
    await user.click(within(notice).getByRole("button", { name: "Close" }));
    expect(within(sheet).queryByRole("alert")).not.toBeInTheDocument();
    expect(refresh).toHaveFocus();
  });

  it("says a failed overage switch in its card, and Try again sends it again", async () => {
    let fail = true;
    mockServer.use(
      http.post(apiUrl("/accounts/:id/overage"), () =>
        fail ? HttpResponse.json({ error: "boom" }, { status: 502 }) : undefined,
      ),
    );
    const { sheet, user } = await openSheet(dana());
    const overage = section(sheet, "Overage (AWS)");
    const toggle = within(overage).getByRole("switch", { name: "Enable overage upstream" });
    const before = toggle.getAttribute("aria-checked");
    await user.click(toggle);
    const notice = await within(overage).findByRole("alert");
    expect(notice).toHaveTextContent("boom");
    expect(toggle).toHaveAttribute("aria-checked", before);

    fail = false;
    await user.click(within(notice).getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(toggle).not.toHaveAttribute("aria-checked", before);
    });
    expect(within(overage).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says a failed model cache refresh in the models card", async () => {
    mockServer.use(
      http.post(apiUrl("/accounts/:id/models/refresh"), () =>
        HttpResponse.json({ error: "boom" }, { status: 500 }),
      ),
    );
    const { sheet, user } = await openSheet(dana());
    const models = section(sheet, "Available models");
    await user.click(within(models).getByRole("button", { name: "Refresh models" }));
    expect(await within(models).findByRole("alert")).toHaveTextContent("boom");
  });
});
