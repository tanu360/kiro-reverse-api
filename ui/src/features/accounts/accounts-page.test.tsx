import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { describe, expect, it, vi } from "vitest";
import { mockDb } from "@/lib/mocks/db";
import { apiUrl } from "@/lib/mocks/http";
import { mockServer } from "@/lib/mocks/node";
import { maskEmailsInText } from "@/lib/privacy";
import { noop } from "@/lib/utils";
import {
  bodyRows,
  captureBodies,
  DANA,
  DANA_MASKED,
  expectAnnounced,
  mockViewport,
  NO_ACCOUNTS_PAGE,
  renderAccounts,
  renderCards,
  setUpAccountsPage,
} from "@/test/accounts-page";
import { closestTo, findIn } from "@/test/dom";
import { renderApp } from "@/test/render";

vi.setConfig({ testTimeout: 15_000 });

setUpAccountsPage();

describe("AccountsPage", () => {
  it("renders one row per account with emails masked under privacy", async () => {
    const { table } = await renderAccounts();
    expect(bodyRows(table)).toHaveLength(mockDb.accounts.length);
    expect(screen.queryByText(DANA)).not.toBeInTheDocument();
    expect(within(table).getByText("Team primary · Pro · Enterprise")).toBeInTheDocument();
  });

  it("shows exactly one status pill per row, worst state first", async () => {
    const { table } = await renderAccounts();
    for (const row of bodyRows(table)) {
      expect(row.querySelectorAll("[data-status]")).toHaveLength(1);
    }
    const banned = within(table).getByText("Banned").closest("tr") as HTMLElement;
    expect(within(banned).queryByText("Out of credits")).not.toBeInTheDocument();
    expect(within(table).getByText("Token expired")).toBeInTheDocument();
  });

  it("filters by nickname as the user types", async () => {
    const { table, user } = await renderAccounts();
    await user.type(
      screen.getByRole("searchbox", { name: "Search email, nickname, notes or tags" }),
      "overfl",
    );
    await waitFor(() => {
      expect(bodyRows(table)).toHaveLength(1);
    });
    expect(within(table).getByText(/^Overflow ·/)).toBeInTheDocument();
  });

  it("filters by the status in the URL and locks a banned account's switch", async () => {
    await renderApp("/accounts?status=banned");
    const table = await screen.findByRole("table", { name: "Accounts" });
    await waitFor(() => {
      expect(bodyRows(table)).toHaveLength(1);
    });
    expect(within(table).getByText("Banned")).toBeInTheDocument();
    expect(within(table).getByRole("switch")).toHaveAttribute("aria-disabled", "true");
  });

  it("groups the problem statuses under Needs attention and narrows them with Issue", async () => {
    const { table, user, router } = await renderAccounts();
    const tabs = screen.getByRole("tablist", { name: "Account status" });
    expect(within(tabs).getByRole("tab", { name: /^All/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await user.click(within(tabs).getByRole("tab", { name: /^Needs attention/ }));
    expect(router.state.location.search).toMatchObject({ status: "attention" });
    await waitFor(() => {
      expect(bodyRows(table).length).toBeLessThan(mockDb.accounts.length);
    });
    for (const row of bodyRows(table)) {
      expect(within(row).queryByText("Active")).not.toBeInTheDocument();
    }

    await user.click(screen.getByRole("button", { name: "Issue: All" }));
    await user.click(await screen.findByRole("menuitemradio", { name: /^Suspended/ }));
    await waitFor(() => {
      expect(bodyRows(table)).toHaveLength(1);
    });
    expect(router.state.location.search).toMatchObject({ status: "suspended" });
    expect(screen.getByText(`1 of ${String(mockDb.accounts.length)}`)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => {
      expect(bodyRows(table)).toHaveLength(mockDb.accounts.length);
    });
    expect(router.state.location.search).not.toHaveProperty("status");
  });

  it("opens an old single-status link on the Needs attention tab", async () => {
    await renderApp("/accounts?status=banned");
    const tabs = await screen.findByRole("tablist", { name: "Account status" });
    expect(within(tabs).getByRole("tab", { name: /^Needs attention/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("button", { name: "Issue: Banned" })).toBeInTheDocument();
  });

  it("filters by plan from its Label: Value select and clears it from All", async () => {
    const { table, user, router } = await renderAccounts();
    await user.click(screen.getByRole("button", { name: "Plan: All" }));
    await user.click(await screen.findByRole("menuitemradio", { name: /^Power/ }));
    await waitFor(() => {
      expect(bodyRows(table)).toHaveLength(1);
    });
    expect(router.state.location.search).toMatchObject({ plan: "power" });
    await waitFor(() => {
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: "Plan: Power" }));
    await user.click(await screen.findByRole("menuitemradio", { name: /^All/ }));
    await waitFor(() => {
      expect(bodyRows(table)).toHaveLength(mockDb.accounts.length);
    });
    expect(router.state.location.search).not.toHaveProperty("plan");
  });

  it("sorts from the Sort by select as a header click would", async () => {
    const { table, user, router } = await renderAccounts();
    await user.click(screen.getByRole("button", { name: "Sort by: Default" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Requests" }));
    const header = within(table).getByRole("columnheader", { name: "Requests" });
    await waitFor(() => {
      expect(header).toHaveAttribute("aria-sort", "descending");
    });
    expect(router.state.location.search).toMatchObject({ sort: "requests", order: "desc" });
    expect(screen.getByRole("button", { name: "Sort by: Requests" })).toBeInTheDocument();
  });

  it("sorts from a column header, most requests first, and keeps the sort in the URL", async () => {
    const { table, user, router } = await renderAccounts();
    const header = within(table).getByRole("columnheader", { name: "Requests" });
    await user.click(within(header).getByRole("button"));
    await waitFor(() => {
      expect(header).toHaveAttribute("aria-sort", "descending");
    });
    expect(router.state.location.search).toMatchObject({ sort: "requests", order: "desc" });
    const top = [...mockDb.accounts].sort((a, b) => b.requestCount - a.requestCount)[0];
    expect(within(bodyRows(table)[0]).getByText(new RegExp(`^${top.nickname} ·`))).toBeVisible();
  });

  it("opens the details sheet from a click on the row", async () => {
    const { table, user } = await renderAccounts();
    const row = within(table).getByText(DANA_MASKED).closest("tr") as HTMLElement;
    await user.click(within(row).getAllByRole("cell")[2]);
    expect(await screen.findByRole("dialog", { name: DANA_MASKED })).toBeInTheDocument();
  });

  it("keeps the selection across filters and batch-deletes it after a confirm", async () => {
    const bodies = captureBodies("post", "/accounts/batch");
    const { table, user } = await renderAccounts();
    const ids = mockDb.accounts.map((account) => account.id);

    await user.click(within(table).getByRole("checkbox", { name: "Select all" }));
    expect(await screen.findByText(`${String(ids.length)} selected`)).toBeInTheDocument();

    await user.type(
      screen.getByRole("searchbox", { name: "Search email, nickname, notes or tags" }),
      "overfl",
    );
    await waitFor(() => {
      expect(bodyRows(table)).toHaveLength(1);
    });
    expect(screen.getByText(`${String(ids.length)} selected`)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete selected" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(`Delete ${String(ids.length)} accounts?`)).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "This deletes the saved sign-in, settings and stats. Past requests stay in the request log. This cannot be undone.",
      ),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    await expectAnnounced(`Deleted ${String(ids.length)} accounts, 0 failed.`);
    expect(bodies).toEqual([{ ids, action: "delete" }]);
    await waitFor(() => {
      expect(screen.queryByText(/ selected$/)).not.toBeInTheDocument();
    });
  });

  it("sends PUT {enabled:false} when the switch is turned off", async () => {
    const bodies = captureBodies("put", "/accounts/:id");
    const { table, user } = await renderAccounts();
    const toggle = within(table).getByRole("switch", { name: `Enable ${DANA_MASKED}` });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    await waitFor(() => {
      expect(bodies).toEqual([{ enabled: false }]);
    });
    await waitFor(() => {
      expect(toggle).not.toBeChecked();
    });
  });

  it("shows a silenced account's switch off, and turning it on puts it back in rotation", async () => {
    const dana = mockDb.accounts.find((account) => account.email.startsWith("dana."));
    if (!dana) throw new Error("fixture missing");
    Object.assign(dana, { enabled: true, silent: true });
    const bodies = captureBodies("put", "/accounts/:id");
    const { table, user } = await renderAccounts();
    const toggle = within(table).getByRole("switch", { name: `Enable ${DANA_MASKED}` });
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    await waitFor(() => {
      expect(bodies).toEqual([{ enabled: true }]);
    });
    await waitFor(() => {
      expect(toggle).toBeChecked();
    });
  });

  it("asks before deleting an account and sends nothing on Cancel", async () => {
    const bodies = captureBodies("delete", "/accounts/:id");
    const { table, user } = await renderAccounts();
    const row = within(table).getByText(DANA_MASKED).closest("tr") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "More actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));

    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(`Delete ${DANA_MASKED}?`)).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "This deletes the saved sign-in, settings and stats. Past requests stay in the request log. This cannot be undone.",
      ),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(bodies).toEqual([]);
    expect(bodyRows(table)).toHaveLength(mockDb.accounts.length);
  });

  it("shows the empty state and opens Add account from it", async () => {
    mockServer.use(http.get(apiUrl("/accounts/page"), () => HttpResponse.json(NO_ACCOUNTS_PAGE)));
    const { user, router } = await renderApp("/accounts");
    const title = await screen.findByText("No accounts yet");
    const empty = closestTo(title, '[data-slot="empty"]');
    await user.click(within(empty).getByRole("button", { name: "Add account" }));
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ add: true });
    });
  });

  it("offers no filters while the list loads: zero counts would read as an empty fleet", async () => {
    mockServer.use(http.get(apiUrl("/accounts/page"), () => new Promise<Response>(noop)));
    await renderApp("/accounts?status=banned&plan=power");
    expect(
      await screen.findByRole("searchbox", { name: "Search email, nickname, notes or tags" }),
    ).toBeInTheDocument();
    const tabs = screen.getByRole("tablist", { name: "Account status" });
    for (const tab of within(tabs).getAllByRole("tab")) {
      expect(tab).toHaveAttribute("aria-disabled", "true");
      expect(tab).not.toHaveTextContent(/\d/);
    }
    expect(screen.queryByRole("button", { name: /^Plan:/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/ of 0$/)).not.toBeInTheDocument();
  });

  it("shows Clear and the result count for a refinement, not for a status tab alone", async () => {
    const { user } = await renderAccounts();
    const tabs = screen.getByRole("tablist", { name: "Account status" });
    await user.click(within(tabs).getByRole("tab", { name: /^Active/ }));
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
    expect(
      screen.queryByText(new RegExp(` of ${String(mockDb.accounts.length)}$`)),
    ).not.toBeInTheDocument();
  });

  it("hides the toolbar after the list fails to load", async () => {
    mockServer.use(
      http.get(apiUrl("/accounts/page"), () => HttpResponse.json({}, { status: 500 })),
    );
    await renderApp("/accounts");
    expect(await screen.findByText("Could not load accounts")).toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  });

  it("shows weight and overage as quiet icons that are not tab stops", async () => {
    const { table } = await renderAccounts();
    for (const label of ["Weight 3", "Overage enabled"]) {
      const text = within(table).getByText(label);
      expect(text.parentElement).not.toHaveAttribute("tabindex");
    }
  });

  it("names the plan meter only for screen readers in the table, under its column header", async () => {
    const { table } = await renderAccounts();
    const row = within(table).getByText(DANA_MASKED).closest("tr") as HTMLElement;
    expect(within(row).getByText("Plan credits")).toHaveClass("sr-only");
    expect(within(row).getByRole("meter")).toHaveTextContent("450 / 1,000");
  });
});

describe("AccountsPage tags", () => {
  function tagFixtures() {
    const dana = mockDb.accounts.find((account) => account.email === DANA);
    const other = mockDb.accounts.find((account) => account.email !== DANA);
    if (!dana || !other) throw new Error("fixture missing");
    dana.tags = ["Team-A", "backup", "ci"];
    dana.notes = "Rotate before the audit";
    other.tags = ["team-a"];
    return { dana, other };
  }

  it("shows tag badges, filters by a tag in the URL and clears it from the Tag select", async () => {
    tagFixtures();
    const { table, user, router } = await renderAccounts("/accounts?tag=TEAM-A");
    await waitFor(() => {
      expect(bodyRows(table)).toHaveLength(2);
    });
    const danaRow = bodyRows(table).find((row) => within(row).queryByText(DANA_MASKED));
    if (!danaRow) throw new Error("dana row missing");
    expect(within(danaRow).getByText("Team-A")).toBeInTheDocument();
    expect(within(danaRow).getByText("backup")).toBeInTheDocument();
    expect(within(danaRow).getByText("+1")).toBeInTheDocument();
    expect(within(danaRow).getByText("1 more tag: ci")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Tag: Team-A" }));
    await user.click(await screen.findByRole("menuitemradio", { name: /^All/ }));
    await waitFor(() => {
      expect(bodyRows(table)).toHaveLength(mockDb.accounts.length);
    });
    expect(router.state.location.search).not.toHaveProperty("tag");
  });

  it("puts a card's tags on a line of their own, under the status and plan line", async () => {
    tagFixtures();
    const { list } = await renderCards();
    const card = within(list)
      .getAllByRole("listitem")
      .find((item) => within(item).queryByText(DANA_MASKED));
    if (!card) throw new Error("dana card missing");
    const meta = findIn(card, '[data-slot="list-card-meta"]');
    const tags = findIn(card, '[data-slot="account-tags"]');
    expect(meta).not.toContainElement(tags);
    expect(meta.compareDocumentPosition(tags) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const tag of ["Team-A", "backup", "ci"]) {
      expect(within(tags).getByText(tag)).toBeInTheDocument();
    }
    expect(within(tags).queryByText(/^\+/)).not.toBeInTheDocument();
  });

  it("filters by a tag named All without mistaking it for the All row", async () => {
    const { dana } = tagFixtures();
    dana.tags = ["All"];
    const { table, user, router } = await renderAccounts();
    await user.click(screen.getByRole("button", { name: "Tag: All" }));
    const allRow = await screen.findByRole("menuitemradio", { name: /^All/ });
    const tagRow = screen.getByRole("menuitemradio", { name: /^“All”/ });
    expect(allRow).toHaveAttribute("aria-checked", "true");
    expect(tagRow).toHaveAttribute("aria-checked", "false");
    await user.click(tagRow);
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ tag: "all" });
    });
    await waitFor(() => {
      expect(bodyRows(table)).toHaveLength(1);
    });
    expect(screen.getByRole("button", { name: "Tag: “All”" })).toBeInTheDocument();
  });

  it("masks an email inside a tag in the Tag select under privacy", async () => {
    const { dana } = tagFixtures();
    dana.tags = ["ops@example.com"];
    const masked = maskEmailsInText("ops@example.com");
    const { user } = await renderAccounts("/accounts?tag=ops@example.com");
    const trigger = await screen.findByRole("button", { name: `Tag: ${masked}` });
    await user.click(trigger);
    expect(
      await screen.findByRole("menuitemradio", { name: (name) => name.startsWith(masked) }),
    ).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain("ops@example.com");
  });

  it("finds an account by a word of its notes", async () => {
    tagFixtures();
    const { table, user } = await renderAccounts();
    await user.type(
      screen.getByRole("searchbox", { name: "Search email, nickname, notes or tags" }),
      "audit",
    );
    await waitFor(() => {
      expect(bodyRows(table)).toHaveLength(1);
    });
    expect(within(table).getByText(DANA_MASKED)).toBeInTheDocument();
  });

  it("adds a tag to the selection from the batch toolbar and clears the selection", async () => {
    const bodies = captureBodies("post", "/accounts/batch");
    const { table, user } = await renderAccounts();
    const rows = bodyRows(table).slice(0, 2);
    for (const row of rows) await user.click(within(row).getAllByRole("checkbox")[0]);
    const bar = await screen.findByRole("toolbar", { name: "Batch actions" });
    await user.click(within(bar).getByRole("button", { name: "Tags" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit tags for 2 accounts" });
    await user.type(within(dialog).getByRole("textbox", { name: "Tag" }), "vip{Enter}");
    await expectAnnounced("Tagged 2 accounts.");
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ action: "addTag", tag: "vip" });
    await waitFor(() => {
      expect(screen.queryByText(/ selected$/)).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(within(table).getAllByText("vip")).toHaveLength(2);
    });
  });

  it("puts every batch action on one phone row, the count as a bare number", async () => {
    mockViewport(390);
    const { list, user } = await renderCards();
    await user.click(within(list).getAllByRole("checkbox")[0]);
    const bar = await screen.findByRole("toolbar", { name: "Batch actions" });
    for (const name of [
      "Enable selected",
      "Disable selected",
      "Refresh usage",
      "Refresh models",
      "Tags",
      "Export selected",
      "Delete selected",
    ]) {
      expect(within(bar).getByRole("button", { name })).toBeInTheDocument();
    }
    expect(within(bar).queryAllByRole("button", { expanded: false })).toHaveLength(0);
    expect(within(bar).getByText("1 selected")).toHaveClass("sr-only");
    expect(within(bar).getByText("1")).toHaveAttribute("aria-hidden", "true");
  });

  it("offers Tags on the phone batch bar", async () => {
    mockViewport(390);
    const { list, user } = await renderCards();
    tagFixtures();
    const checkboxes = within(list).getAllByRole("checkbox");
    await user.click(checkboxes[0]);
    const bar = await screen.findByRole("toolbar", { name: "Batch actions" });
    await user.click(within(bar).getByRole("button", { name: "Tags" }));
    expect(
      await screen.findByRole("dialog", { name: "Edit tags for 1 account" }),
    ).toBeInTheDocument();
  });
});
