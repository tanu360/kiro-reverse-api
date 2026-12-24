import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { describe, expect, it, vi } from "vitest";
import { mockDb } from "@/lib/mocks/db";
import { makeAccount } from "@/lib/mocks/fixtures";
import { apiUrl } from "@/lib/mocks/http";
import { mockServer } from "@/lib/mocks/node";
import { maskEmailsInText } from "@/lib/privacy";
import { noop } from "@/lib/utils";
import {
  bodyRows,
  captureBodies,
  cardNotice,
  DANA,
  DANA_MASKED,
  expectAnnounced,
  mockViewport,
  NO_ACCOUNTS_PAGE,
  renderAccounts,
  renderCards,
  setUpAccountsPage,
} from "@/test/accounts-page";
import { findIn, present } from "@/test/dom";
import { renderApp } from "@/test/render";

vi.setConfig({ testTimeout: 15_000 });

setUpAccountsPage();

describe("AccountsPage layout", () => {
  it("hides the low-priority columns on a narrower table and pins the row actions", async () => {
    const { table } = await renderAccounts();
    const header = (name: string) => within(table).getByRole("columnheader", { name });
    expect(header("Requests")).toHaveClass("hidden", "@4xl/data-table:table-cell");
    expect(header("Last used")).toHaveClass("hidden", "@5xl/data-table:table-cell");
    expect(header("Token expiry")).toHaveClass("hidden", "@6xl/data-table:table-cell");
    for (const name of ["Account", "Status", "Usage", "Enabled"]) {
      expect(header(name)).not.toHaveClass("hidden");
    }
    const actions = present(within(bodyRows(table)[0]).getAllByRole("cell").at(-1), "last cell");
    expect(actions).toHaveClass("sticky", "right-0");
  });

  it("selects a card from its checkbox and opens details from the card", async () => {
    const { list, user } = await renderCards();
    const checkbox = within(list).getByRole("checkbox", { name: `Select ${DANA_MASKED}` });
    await user.click(checkbox);
    expect(await screen.findByText("1 selected")).toBeInTheDocument();
    expect(checkbox).toBeChecked();
    await user.click(within(list).getByRole("button", { name: `Open details for ${DANA_MASKED}` }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("moves focus to Select all when Clear selection removes the batch bar", async () => {
    const { table, user } = await renderAccounts();
    await user.click(within(bodyRows(table)[0]).getByRole("checkbox"));
    const bar = await screen.findByRole("toolbar", { name: "Batch actions" });
    await user.click(within(bar).getByRole("button", { name: "Clear selection" }));
    await waitFor(() => {
      expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
    });
    expect(document.activeElement).toHaveAttribute("aria-label", "Select all");
  });

  it("puts the batch toolbar after the list, sticky, with a menu for the rest on phones", async () => {
    mockViewport(390);
    const bodies = captureBodies("post", "/accounts/batch");
    const { list, user } = await renderCards();
    const checkboxes = within(list).getAllByRole("checkbox");
    await user.click(checkboxes[checkboxes.length - 1]);

    const bar = await screen.findByRole("toolbar", { name: "Batch actions" });
    expect(list.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(bar).toHaveAttribute("data-slot", "batch-bar");
    expect(bar.className).toMatch(/(^|\s)sticky(\s|$)/);
    for (const name of ["Enable selected", "Disable selected"]) {
      expect(within(bar).getByRole("button", { name })).toBeInTheDocument();
    }

    await user.click(within(bar).getByRole("button", { name: "Delete selected" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(bodies).toHaveLength(1);
    });
  });

  it("leaves banned accounts out of a batch Enable and says so, as the row switch does", async () => {
    const bodies = captureBodies("post", "/accounts/batch");
    const banned = mockDb.accounts.find((a) => a.email === DANA);
    const other = mockDb.accounts.find((a) => a.email !== DANA);
    if (!banned || !other) throw new Error("fixture accounts missing");
    Object.assign(banned, { banStatus: "BANNED", enabled: false });
    Object.assign(other, { banStatus: "", enabled: false, silent: false });
    const { table, user } = await renderAccounts();
    for (const account of [banned, other]) {
      const name = `Select ${maskEmailsInText(account.email)}`;
      await user.click(await within(table).findByRole("checkbox", { name }));
    }

    await user.click(screen.getByRole("button", { name: "Enable selected" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Enable 1 account?")).toBeInTheDocument();
    expect(
      within(dialog).getByText("1 banned account stays off. Sign in again to lift a ban."),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Enable" }));
    await waitFor(() => {
      expect(bodies).toEqual([{ ids: [other.id], action: "enable" }]);
    });
  });

  it("refreshes the selection's models in one batch call and reports the result", async () => {
    mockServer.use(
      http.post(apiUrl("/accounts/batch"), async ({ request }) => {
        const { ids } = (await request.clone().json()) as { ids: string[] };
        return HttpResponse.json({
          success: true,
          refreshed: ids.length - 1,
          failed: 1,
          models: 12,
          results: ids.map((id, index) =>
            index === ids.length - 1 ? { id, ok: false, error: "upstream 500" } : { id, ok: true },
          ),
        });
      }),
    );
    const bodies = captureBodies("post", "/accounts/batch");
    const { table, user } = await renderAccounts();
    const rows = bodyRows(table).slice(0, 3);
    for (const row of rows) await user.click(within(row).getAllByRole("checkbox")[0]);
    const bar = await screen.findByRole("toolbar", { name: "Batch actions" });
    await user.click(within(bar).getByRole("button", { name: "Refresh models" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Refresh models" }));
    const notice = await cardNotice();
    expect(notice).toHaveTextContent(
      /^Refreshed models for 2 accounts, 1 failed\. .+: upstream 500$/,
    );
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ action: "refreshModels" });
    const sent = (bodies[0] as { ids: string[] }).ids;
    expect(sent).toHaveLength(3);
    expect(await screen.findByText("1 selected")).toBeInTheDocument();

    await user.click(within(notice).getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(bodies).toHaveLength(2);
    });
    expect(bodies[1]).toEqual({ action: "refreshModels", ids: [sent[2]] });
  });

  it("keeps the selection and says why in the card when a batch request fails", async () => {
    mockServer.use(
      http.post(apiUrl("/accounts/batch"), () =>
        HttpResponse.json({ error: "boom" }, { status: 500 }),
      ),
    );
    const { table, user } = await renderAccounts();
    await user.click(within(bodyRows(table)[0]).getAllByRole("checkbox")[0]);
    const bar = await screen.findByRole("toolbar", { name: "Batch actions" });
    await user.click(within(bar).getByRole("button", { name: "Disable selected" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Disable" }),
    );
    expect(await cardNotice()).toHaveTextContent("boom");
    expect(screen.getByText("1 selected")).toBeInTheDocument();
    await user.click(within(await cardNotice()).getByRole("button", { name: "Close" }));
    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
    expect(within(bar).getByRole("button", { name: "Disable selected" })).toHaveFocus();
  });

  it("keeps the batch bar as it was while a batch runs, its close button out of the way", async () => {
    let release: () => void = noop;
    mockServer.use(
      http.post(apiUrl("/accounts/batch"), async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return undefined;
      }),
    );
    const { table, user } = await renderAccounts();
    await user.click(within(bodyRows(table)[0]).getAllByRole("checkbox")[0]);
    const bar = await screen.findByRole("toolbar", { name: "Batch actions" });
    const disable = within(bar).getByRole("button", { name: "Disable selected" });
    await user.click(disable);
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Disable" }),
    );
    await waitFor(() => {
      expect(disable).toHaveAttribute("aria-busy", "true");
    });
    const count = within(bar).getByText("1 selected");
    expect(within(count).getByText("Processing…")).toHaveClass("sr-only");
    const clear = within(bar).getByRole("button", { name: "Clear selection", hidden: true });
    expect(clear).toHaveClass("invisible");
    expect(clear).toBeDisabled();
    release();
    await waitFor(() => {
      expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
    });
  });

  it("drops a batch's failure in the card once its accounts are gone", async () => {
    mockServer.use(
      http.post(apiUrl("/accounts/batch"), () =>
        HttpResponse.json({ error: "boom" }, { status: 500 }),
      ),
    );
    const { table, user, queryClient } = await renderAccounts();
    const row = within(table).getByText(DANA_MASKED).closest("tr") as HTMLElement;
    await user.click(within(row).getAllByRole("checkbox")[0]);
    const bar = await screen.findByRole("toolbar", { name: "Batch actions" });
    await user.click(within(bar).getByRole("button", { name: "Disable selected" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Disable" }),
    );
    expect(await cardNotice()).toHaveTextContent("boom");
    mockDb.accounts.splice(
      mockDb.accounts.findIndex((account) => account.email === DANA),
      1,
    );
    await queryClient.invalidateQueries();
    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  it("says a sheet action's failure in the card when it lands after the sheet closed", async () => {
    let release: () => void = noop;
    mockServer.use(
      http.post(apiUrl("/accounts/:id/refresh"), async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return HttpResponse.json({ error: "boom" }, { status: 500 });
      }),
    );
    const { table, user } = await renderAccounts();
    const row = within(table).getByText(DANA_MASKED).closest("tr") as HTMLElement;
    await user.click(within(row).getAllByRole("cell")[2]);
    const sheet = await screen.findByRole("dialog", { name: DANA_MASKED });
    const refresh = within(sheet).getByRole("button", { name: "Refresh usage" });
    await user.click(refresh);
    await waitFor(() => {
      expect(refresh).toHaveAttribute("aria-busy", "true");
    });
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    release();
    expect(await cardNotice()).toHaveTextContent("boom");
  });

  it("moves focus to Select all once an account deleted from its sheet is gone", async () => {
    const { table, user } = await renderAccounts();
    const row = within(table).getByText(DANA_MASKED).closest("tr") as HTMLElement;
    await user.click(within(row).getAllByRole("cell")[2]);
    const sheet = await screen.findByRole("dialog", { name: DANA_MASKED });
    await user.click(within(sheet).getByRole("button", { name: "More actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }),
    );
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(document.activeElement).toHaveAttribute("aria-label", "Select all");
    });
  });

  it("says a failed token refresh in the card, and Try again sends it again", async () => {
    let fail = true;
    const calls: string[] = [];
    mockServer.use(
      http.post(apiUrl("/accounts/:id/refresh"), ({ params }) => {
        calls.push(String(params.id));
        return fail ? HttpResponse.json({ error: "boom" }, { status: 500 }) : undefined;
      }),
    );
    const { table, user } = await renderAccounts();
    const row = within(table).getByText(DANA_MASKED).closest("tr") as HTMLElement;
    const refresh = within(row).getByRole("button", { name: "Refresh usage" });
    await user.click(refresh);
    const notice = await cardNotice();
    expect(notice).toHaveTextContent("boom");

    fail = false;
    await user.click(within(notice).getByRole("button", { name: "Try again" }));
    await expectAnnounced("The usage was refreshed.");
    expect(calls).toHaveLength(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(refresh).toHaveFocus();
  });

  it("drops a row's failure in the card once its account is gone", async () => {
    mockServer.use(
      http.post(apiUrl("/accounts/:id/refresh"), () =>
        HttpResponse.json({ error: "boom" }, { status: 500 }),
      ),
    );
    const { table, user, queryClient } = await renderAccounts();
    const row = within(table).getByText(DANA_MASKED).closest("tr") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "Refresh usage" }));
    expect(await cardNotice()).toHaveTextContent("boom");
    mockDb.accounts.splice(
      mockDb.accounts.findIndex((account) => account.email === DANA),
      1,
    );
    await queryClient.invalidateQueries();
    await waitFor(() => {
      expect(within(table).queryByText(DANA_MASKED)).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  it("drops the card's failure once the account's sheet acts again", async () => {
    let fail = true;
    mockServer.use(
      http.post(apiUrl("/accounts/:id/refresh"), () =>
        fail ? HttpResponse.json({ error: "boom" }, { status: 500 }) : undefined,
      ),
    );
    const { table, user } = await renderAccounts();
    const row = within(table).getByText(DANA_MASKED).closest("tr") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "Refresh usage" }));
    expect(await cardNotice()).toHaveTextContent("boom");

    fail = false;
    await user.click(within(row).getAllByRole("cell")[2]);
    const sheet = await screen.findByRole("dialog", { name: DANA_MASKED });
    await user.click(within(sheet).getByRole("button", { name: "Refresh usage" }));
    await expectAnnounced("The usage was refreshed.");
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("spins the row menu while an account is deleted and says it once gone", async () => {
    let release: () => void = noop;
    mockServer.use(
      http.delete(apiUrl("/accounts/:id"), async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return undefined;
      }),
    );
    const { table, user } = await renderAccounts();
    const row = within(table).getByText(DANA_MASKED).closest("tr") as HTMLElement;
    const more = within(row).getByRole("button", { name: "More actions" });
    await user.click(more);
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }),
    );
    await waitFor(() => {
      expect(more).toHaveAttribute("aria-busy", "true");
    });
    release();
    await expectAnnounced("The account was deleted.");
    await waitFor(() => {
      expect(within(table).queryByText(DANA_MASKED)).not.toBeInTheDocument();
    });
  });

  it("turns Refresh models off while no account is in rotation, as the sweep reads only those", async () => {
    mockDb.accounts = mockDb.accounts.map((account) => ({ ...account, enabled: false }));
    await renderAccounts();
    expect(screen.getByRole("button", { name: "Refresh models" })).toBeDisabled();
  });

  it("spins Refresh models while the sweep runs and reads out the result", async () => {
    let release: () => void = noop;
    mockServer.use(
      http.post(apiUrl("/accounts/models/refresh"), async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return undefined;
      }),
    );
    const { user } = await renderAccounts();
    const button = screen.getByRole("button", { name: "Refresh models" });
    await user.click(button);
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Refresh models",
      }),
    );
    await waitFor(() => {
      expect(button).toHaveAttribute("aria-busy", "true");
    });
    release();
    await expectAnnounced(/^Models refreshed\. \d+ available\.$/);
    expect(button).not.toHaveAttribute("aria-busy");
  });

  it("exports the selection from the batch toolbar with only those accounts checked", async () => {
    const { table, user } = await renderAccounts();
    await user.click(within(bodyRows(table)[0]).getAllByRole("checkbox")[0]);
    const bar = await screen.findByRole("toolbar", { name: "Batch actions" });
    await user.click(within(bar).getByRole("button", { name: "Export selected" }));
    const dialog = await screen.findByRole("dialog", { name: "Export accounts" });
    expect(within(dialog).getByText("1 selected")).toBeInTheDocument();
  });

  it("shows the header actions as icons on phones and Export in the tab row", async () => {
    mockViewport(390);
    await renderCards();
    const main = screen.getByRole("main");
    const header = findIn(main, '[data-slot="page-header-actions"]');
    const names = within(header)
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label") ?? button.textContent);
    expect(names).toEqual(["Refresh models", "Add account"]);
    expect(within(header).getByText("Refresh models")).toHaveClass("sr-only");
    expect(within(header).getByText("Add account")).toHaveClass("sr-only");
    expect(within(main).getByRole("button", { name: "Sort by: Default" })).toBeInTheDocument();
    expect(within(main).getByRole("button", { name: "Export" })).toBeInTheDocument();
  });

  it("puts Export at the end of the status tab row, not in the header", async () => {
    await renderAccounts();
    const main = screen.getByRole("main");
    const header = findIn(main, '[data-slot="page-header-actions"]');
    const names = within(header)
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label") ?? button.textContent);
    expect(names).toEqual(["Refresh models", "Add account"]);
    const toolbar = findIn(main, '[data-slot="accounts-toolbar"]');
    const exportButton = await within(toolbar).findByRole("button", { name: "Export" });
    expect(within(screen.getByRole("tablist")).queryByRole("button")).not.toBeInTheDocument();
    expect(exportButton).toBeInTheDocument();
  });

  it("shows only the empty state inside the card when there are no accounts", async () => {
    mockServer.use(http.get(apiUrl("/accounts/page"), () => HttpResponse.json(NO_ACCOUNTS_PAGE)));
    await renderApp("/accounts");
    await screen.findByText("No accounts yet");
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Refresh models" })).not.toBeInTheDocument();
  });
});

describe("AccountsPage over many accounts", () => {
  function manyAccounts() {
    for (let i = 0; i < 60; i++) {
      const n = String(i).padStart(2, "0");
      mockDb.accounts.push(
        makeAccount({ id: `many-${n}`, email: `u${n}@example.com`, enabled: i % 3 !== 0 }),
      );
    }
  }

  function capturePages(): URLSearchParams[] {
    const pages: URLSearchParams[] = [];
    mockServer.use(
      http.get(apiUrl("/accounts/page"), ({ request }) => {
        pages.push(new URL(request.url).searchParams);
        return undefined;
      }),
    );
    return pages;
  }

  it("asks the server for one page at a time and never for the whole list", async () => {
    manyAccounts();
    let wholeList = 0;
    mockServer.use(
      http.get(apiUrl("/accounts"), () => {
        wholeList++;
        return undefined;
      }),
    );
    const pages = capturePages();
    const total = mockDb.accounts.length;
    const { table, user, router } = await renderAccounts();
    expect(bodyRows(table)).toHaveLength(25);
    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ page: 2 });
    });
    await waitFor(() => {
      expect(within(table).queryByText(DANA_MASKED)).not.toBeInTheDocument();
    });
    expect(Object.fromEntries(pages.at(-1) ?? [])).toEqual({ page: "2", pageSize: "25" });
    expect(
      screen.getByRole("tab", { name: new RegExp(`^All.*${String(total)}`) }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /^Disabled/ }));
    await waitFor(() => {
      expect(pages.at(-1)?.get("status")).toBe("disabled");
    });
    expect(pages.at(-1)?.has("page")).toBe(false);
    expect(wholeList).toBe(0);
  });

  it("asks once the typing pauses, not for every key", async () => {
    manyAccounts();
    const pages = capturePages();
    const { user } = await renderApp("/accounts?page=2");
    const table = await screen.findByRole("table", { name: "Accounts" });
    await waitFor(() => {
      expect(bodyRows(table)).toHaveLength(25);
    });
    const before = pages.length;
    await user.type(
      screen.getByRole("searchbox", { name: "Search email, nickname, notes or tags" }),
      "u4",
    );
    await waitFor(() => {
      expect(bodyRows(table)).toHaveLength(10);
    });
    const searches = pages.slice(before).map((page) => page.get("search"));
    expect(searches.filter(Boolean)).toEqual(["u4"]);
  });

  it("shows the last page for a page past the end", async () => {
    manyAccounts();
    await renderApp("/accounts?page=99");
    const table = await screen.findByRole("table", { name: "Accounts" });
    await waitFor(() => {
      expect(bodyRows(table)).toHaveLength(mockDb.accounts.length - 50);
    });
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
  });

  it("offers every matching account once the page is selected, and runs the batch on them", async () => {
    manyAccounts();
    const bodies = captureBodies("post", "/accounts/batch");
    const { user } = await renderApp("/accounts?q=example.com&pageSize=10&sort=account&order=desc");
    const table = await screen.findByRole("table", { name: "Accounts" });
    await waitFor(() => {
      expect(bodyRows(table)).toHaveLength(10);
    });
    const view = screen.getByRole("main");
    expect(within(view).queryByText(/on this page are selected/)).not.toBeInTheDocument();
    await user.click(within(table).getByRole("checkbox", { name: "Select all" }));
    expect(screen.getByText("All 10 accounts on this page are selected.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Select all 60 that match" }));
    expect(await screen.findByText("60 selected")).toBeInTheDocument();
    expect(screen.queryByText(/on this page are selected/)).not.toBeInTheDocument();
    expect(document.activeElement).toHaveAttribute("aria-label", "Select all");

    await user.click(screen.getByRole("button", { name: "Disable selected" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Disable" }),
    );
    await waitFor(() => {
      expect(bodies).toHaveLength(1);
    });
    const { ids } = bodies[0] as { ids: string[] };
    expect(new Set(ids).size).toBe(60);
    expect(ids.every((id) => id.startsWith("many-"))).toBe(true);
  });

  it("offers no select-all while the rows of the previous filter are still shown", async () => {
    manyAccounts();
    let release: () => void = noop;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    mockServer.use(
      http.get(apiUrl("/accounts/page"), async ({ request }) => {
        if (new URL(request.url).searchParams.get("status") === "disabled") await held;
        return undefined;
      }),
    );
    const { table, user, router } = await renderAccounts("/accounts?pageSize=10");
    await user.click(within(table).getByRole("checkbox", { name: "Select all" }));
    expect(screen.getByRole("button", { name: /^Select all \d+ accounts$/ })).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: /^Disabled/ }));
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ status: "disabled" });
    });
    expect(screen.queryByText(/on this page are selected/)).not.toBeInTheDocument();
    release();
  });

  it("offers the rest of a filter whatever is selected outside it", async () => {
    manyAccounts();
    const { user } = await renderApp("/accounts?q=example.com&pageSize=10&status=active");
    const table = await screen.findByRole("table", { name: "Accounts" });
    await waitFor(() => {
      expect(bodyRows(table)).toHaveLength(10);
    });
    const selectShown = within(table).getByRole("checkbox", { name: "Select all" });
    await user.click(selectShown);
    await waitFor(() => {
      expect(selectShown).toBeChecked();
    });
    await user.click(screen.getByRole("tab", { name: /^Disabled/ }));
    await waitFor(() => {
      expect(selectShown).not.toBeChecked();
    });
    await user.click(selectShown);
    await user.click(await screen.findByRole("button", { name: "Select all 20 that match" }));
    expect(await screen.findByText("30 selected")).toBeInTheDocument();
    expect(screen.queryByText(/on this page are selected/)).not.toBeInTheDocument();
  });

  it("drops a selected account of another page once it is gone, and only that one", async () => {
    manyAccounts();
    const { table, user, queryClient } = await renderAccounts("/accounts?pageSize=10");
    await user.click(within(table).getByRole("checkbox", { name: "Select all" }));
    await user.click(
      screen.getByRole("button", { name: `Select all ${String(mockDb.accounts.length)} accounts` }),
    );
    const all = mockDb.accounts.length;
    expect(await screen.findByText(`${String(all)} selected`)).toBeInTheDocument();
    mockDb.accounts = mockDb.accounts.filter((account) => account.id !== "many-55");
    await queryClient.invalidateQueries();
    expect(await screen.findByText(`${String(all - 1)} selected`)).toBeInTheDocument();
  });

  it("keeps the details sheet open when the account's row leaves the page", async () => {
    const { user, queryClient } = await renderAccounts("/accounts?status=active");
    const table = screen.getByRole("table", { name: "Accounts" });
    const row = within(table).getByText(DANA_MASKED).closest("tr") as HTMLElement;
    await user.click(within(row).getAllByRole("cell")[2]);
    const sheet = await screen.findByRole("dialog", { name: DANA_MASKED });
    const dana = mockDb.accounts.find((account) => account.email === DANA);
    if (!dana) throw new Error("fixture missing");
    dana.enabled = false;
    await queryClient.invalidateQueries();
    await waitFor(() => {
      expect(within(sheet).getByText("Disabled")).toBeInTheDocument();
    });
    expect(within(table).queryByText(DANA_MASKED)).not.toBeInTheDocument();
  });
});
