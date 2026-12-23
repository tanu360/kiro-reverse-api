import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, describe, expect, it, type MockInstance, vi } from "vitest";
import type { AccountsPage } from "@/lib/api/types";
import { mockDb } from "@/lib/mocks/db";
import { makeAccount } from "@/lib/mocks/fixtures";
import { apiUrl } from "@/lib/mocks/http";
import { mockServer } from "@/lib/mocks/node";
import { maskEmailsInText } from "@/lib/privacy";
import { renderApp } from "@/test/render";

// The whole app renders per test, and DataTable renders the rows twice (table and cards, one
// hidden by a container query), so a busy run needs more than the 5 s default.
vi.setConfig({ testTimeout: 15_000 });

const DANA = "dana.whitfield@northwind-labs.com";
const DANA_MASKED = "da***@no***.com";

const NO_ACCOUNTS_PAGE: AccountsPage = {
  accounts: [],
  total: 0,
  page: 1,
  pageSize: 25,
  allAccounts: 0,
  inRotation: 0,
  filters: { status: [], plan: [], auth: [], region: [], enabled: [], tag: [] },
};

/** Records the JSON body of every matching request, then lets the feature mock answer it. */
function captureBodies(method: "post" | "put" | "delete", path: string): unknown[] {
  const bodies: unknown[] = [];
  mockServer.use(
    http[method](apiUrl(path), async ({ request }) => {
      bodies.push(method === "delete" ? null : await request.clone().json());
      return undefined;
    }),
  );
  return bodies;
}

async function renderAccounts(path = "/accounts") {
  const view = await renderApp(path);
  const table = await screen.findByRole("table", { name: "Accounts" });
  await within(table).findByText(DANA_MASKED);
  return { ...view, table };
}

/** A result read out by the app's hidden live region. */
async function expectAnnounced(text: string | RegExp): Promise<void> {
  const line = await screen.findByText(text);
  expect(line.closest('[data-slot="live-announcer"]')).not.toBeNull();
}

/** The one-line failure at the top of the accounts card. */
async function cardNotice(): Promise<HTMLElement> {
  const card = screen.getByRole("main").querySelector('[data-slot="data-table-card-body"]');
  return within(card as HTMLElement).findByRole("alert");
}

function bodyRows(table: HTMLElement): HTMLElement[] {
  return within(table).getAllByRole("row").slice(1);
}

const spies: MockInstance[] = [];
afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

/** Answers width media queries as a viewport of `width` px would (no pointer queries). */
function mockViewport(width: number): void {
  spies.push(
    vi.spyOn(window, "matchMedia").mockImplementation((query: string) => {
      const max = /max-width:\s*(\d+)px/.exec(query);
      const min = /min-width:\s*(\d+)px/.exec(query);
      const matches =
        !query.includes("pointer") &&
        (!max || width <= Number(max[1])) &&
        (!min || width >= Number(min[1]));
      return {
        matches,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      } as MediaQueryList;
    }),
  );
}

async function renderCards(path = "/accounts") {
  const view = await renderApp(path);
  const list = await screen.findByRole("list", { name: "Accounts" });
  await within(list).findByText(DANA_MASKED);
  return { ...view, list };
}

describe("AccountsPage", () => {
  it("renders one row per account with emails masked under privacy", async () => {
    const { table } = await renderAccounts();
    expect(bodyRows(table)).toHaveLength(mockDb.accounts.length);
    expect(screen.queryByText(DANA)).not.toBeInTheDocument();
    // Nickname, plan and sign-in method share one quiet line under the email.
    expect(within(table).getByText("Team primary · Pro · Enterprise")).toBeInTheDocument();
  });

  it("shows exactly one status pill per row, worst state first", async () => {
    const { table } = await renderAccounts();
    for (const row of bodyRows(table)) {
      expect(row.querySelectorAll("[data-status]")).toHaveLength(1);
    }
    // Banned and out of credits: the ban wins.
    const banned = within(table).getByText("Banned").closest("tr") as HTMLElement;
    expect(within(banned).queryByText("Out of credits")).not.toBeInTheDocument();
    expect(within(table).getByText("Token expired")).toBeInTheDocument();
  });

  it("filters by nickname as the user types", async () => {
    const { table, user } = await renderAccounts();
    // A placeholder short enough for the search's narrowest width; the label names the fields.
    expect(
      screen.getByRole("searchbox", { name: "Search email, nickname, notes or tags" }),
    ).toHaveAttribute("placeholder", "Search accounts");
    await user.type(
      screen.getByRole("searchbox", { name: "Search email, nickname, notes or tags" }),
      "overfl",
    );
    await waitFor(() => expect(bodyRows(table)).toHaveLength(1));
    expect(within(table).getByText(/^Overflow ·/)).toBeInTheDocument();
  });

  it("filters by the status in the URL and locks a banned account's switch", async () => {
    await renderApp("/accounts?status=banned");
    const table = await screen.findByRole("table", { name: "Accounts" });
    await waitFor(() => expect(bodyRows(table)).toHaveLength(1));
    expect(within(table).getByText("Banned")).toBeInTheDocument();
    // The switch stays in its column, locked, so every row lines up.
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
    await waitFor(() => expect(bodyRows(table).length).toBeLessThan(mockDb.accounts.length));
    for (const row of bodyRows(table)) {
      expect(within(row).queryByText("Active")).not.toBeInTheDocument();
    }

    await user.click(screen.getByRole("button", { name: "Issue: All" }));
    await user.click(await screen.findByRole("menuitemradio", { name: /^Suspended/ }));
    await waitFor(() => expect(bodyRows(table)).toHaveLength(1));
    expect(router.state.location.search).toMatchObject({ status: "suspended" });
    expect(screen.getByText(`1 of ${mockDb.accounts.length}`)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(bodyRows(table)).toHaveLength(mockDb.accounts.length));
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
    await waitFor(() => expect(bodyRows(table)).toHaveLength(1));
    expect(router.state.location.search).toMatchObject({ plan: "power" });
    // The first menu must finish closing, or its rows answer the next query.
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Plan: Power" }));
    await user.click(await screen.findByRole("menuitemradio", { name: /^All/ }));
    await waitFor(() => expect(bodyRows(table)).toHaveLength(mockDb.accounts.length));
    expect(router.state.location.search).not.toHaveProperty("plan");
  });

  it("sorts from the Sort by select as a header click would", async () => {
    const { table, user, router } = await renderAccounts();
    await user.click(screen.getByRole("button", { name: "Sort by: Default" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Requests" }));
    const header = within(table).getByRole("columnheader", { name: "Requests" });
    await waitFor(() => expect(header).toHaveAttribute("aria-sort", "descending"));
    expect(router.state.location.search).toMatchObject({ sort: "requests", order: "desc" });
    expect(screen.getByRole("button", { name: "Sort by: Requests" })).toBeInTheDocument();
  });

  it("sorts from a column header, most requests first, and keeps the sort in the URL", async () => {
    const { table, user, router } = await renderAccounts();
    const header = within(table).getByRole("columnheader", { name: "Requests" });
    await user.click(within(header).getByRole("button"));
    await waitFor(() => expect(header).toHaveAttribute("aria-sort", "descending"));
    expect(router.state.location.search).toMatchObject({ sort: "requests", order: "desc" });
    const top = [...mockDb.accounts].sort((a, b) => b.requestCount - a.requestCount)[0];
    expect(within(bodyRows(table)[0]).getByText(new RegExp(`^${top.nickname} ·`))).toBeVisible();
  });

  it("opens the details sheet from a click on the row", async () => {
    const { table, user } = await renderAccounts();
    const row = within(table).getByText(DANA_MASKED).closest("tr") as HTMLElement;
    await user.click(within(row).getAllByRole("cell")[2]);
    // The sheet is titled with the clicked account's (masked) email, so this proves the row
    // opened its own account's details, not another row's or another dialog.
    expect(await screen.findByRole("dialog", { name: DANA_MASKED })).toBeInTheDocument();
  });

  it("keeps the selection across filters and batch-deletes it after a confirm", async () => {
    const bodies = captureBodies("post", "/accounts/batch");
    const { table, user } = await renderAccounts();
    const ids = mockDb.accounts.map((account) => account.id);

    await user.click(within(table).getByRole("checkbox", { name: "Select all" }));
    expect(await screen.findByText(`${ids.length} selected`)).toBeInTheDocument();

    await user.type(
      screen.getByRole("searchbox", { name: "Search email, nickname, notes or tags" }),
      "overfl",
    );
    await waitFor(() => expect(bodyRows(table)).toHaveLength(1));
    expect(screen.getByText(`${ids.length} selected`)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete selected" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(`Delete ${ids.length} accounts?`)).toBeInTheDocument();
    expect(
      within(dialog).getByText("Usage history is removed as well. This cannot be undone."),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    await expectAnnounced(`Deleted ${ids.length} accounts, 0 failed.`);
    expect(bodies).toEqual([{ ids, action: "delete" }]);
    await waitFor(() => expect(screen.queryByText(/ selected$/)).not.toBeInTheDocument());
  });

  it("sends PUT {enabled:false} when the switch is turned off", async () => {
    const bodies = captureBodies("put", "/accounts/:id");
    const { table, user } = await renderAccounts();
    const toggle = within(table).getByRole("switch", { name: `Enable ${DANA_MASKED}` });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    await waitFor(() => expect(bodies).toEqual([{ enabled: false }]));
    await waitFor(() => expect(toggle).not.toBeChecked());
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
    await waitFor(() => expect(bodies).toEqual([{ enabled: true }]));
    await waitFor(() => expect(toggle).toBeChecked());
    expect(dana.silent).toBe(false);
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
      within(dialog).getByText("Usage history is removed as well. This cannot be undone."),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(bodies).toEqual([]);
    expect(bodyRows(table)).toHaveLength(mockDb.accounts.length);
  });

  it("shows the empty state and opens Add account from it", async () => {
    mockServer.use(http.get(apiUrl("/accounts/page"), () => HttpResponse.json(NO_ACCOUNTS_PAGE)));
    const { user, router } = await renderApp("/accounts");
    const title = await screen.findByText("No accounts yet");
    expect(screen.getByText("Add an account to start serving requests.")).toBeInTheDocument();
    const empty = title.closest('[data-slot="empty"]') as HTMLElement;
    await user.click(within(empty).getByRole("button", { name: "Add account" }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ add: true }));
  });

  it("offers no filters while the list loads: zero counts would read as an empty fleet", async () => {
    mockServer.use(http.get(apiUrl("/accounts/page"), () => new Promise<Response>(() => {})));
    await renderApp("/accounts?status=banned&plan=power");
    expect(
      await screen.findByRole("searchbox", { name: "Search email, nickname, notes or tags" }),
    ).toBeInTheDocument();
    // The tabs hold their place, disabled and without counts, so the table does not shift.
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
      screen.queryByText(new RegExp(` of ${mockDb.accounts.length}$`)),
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
      expect(text).toHaveClass("sr-only");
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

describe("AccountsPage layout", () => {
  it("switches between the table and the cards on the table's own width", async () => {
    const { container } = await renderAccounts();
    // jsdom has no container queries: check the classes that pick one view under 42rem.
    const cards = container.querySelector('[data-slot="data-table-cards"]') as HTMLElement;
    expect(cards).toHaveClass("@2xl/data-table:hidden");
    const view = container.querySelector('[data-slot="data-table-view"]') as HTMLElement;
    expect(view).toHaveClass("hidden", "@2xl/data-table:block");
    // The cards are rows divided inside the one card, not cards in a card.
    expect(within(cards).getByRole("list", { name: "Accounts" })).toHaveClass("divide-y");
  });

  it("hides the low-priority columns on a narrower table and pins the row actions", async () => {
    const { table } = await renderAccounts();
    const header = (name: string) => within(table).getByRole("columnheader", { name });
    expect(header("Requests")).toHaveClass("hidden", "@4xl/data-table:table-cell");
    expect(header("Last used")).toHaveClass("hidden", "@5xl/data-table:table-cell");
    expect(header("Token expiry")).toHaveClass("hidden", "@6xl/data-table:table-cell");
    for (const name of ["Account", "Status", "Usage", "Enabled"]) {
      expect(header(name)).not.toHaveClass("hidden");
    }
    const actions = within(bodyRows(table)[0]).getAllByRole("cell").at(-1) as HTMLElement;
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
    await waitFor(() => expect(screen.queryByRole("toolbar")).not.toBeInTheDocument());
    expect(document.activeElement).toHaveAttribute("aria-label", "Select all");
  });

  it("puts the batch toolbar after the list, sticky, with a menu for the rest on phones", async () => {
    mockViewport(390);
    const bodies = captureBodies("post", "/accounts/batch");
    const { list, user } = await renderCards();
    const checkboxes = within(list).getAllByRole("checkbox");
    await user.click(checkboxes[checkboxes.length - 1]);

    const bar = await screen.findByRole("toolbar", { name: "Batch actions" });
    // After the list in the DOM, so `sticky bottom-*` keeps it in view while the list scrolls.
    expect(list.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(bar).toHaveAttribute("data-slot", "batch-bar");
    expect(bar.className).toMatch(/(^|\s)sticky(\s|$)/);
    for (const name of ["Enable selected", "Disable selected"]) {
      expect(within(bar).getByRole("button", { name })).toBeInTheDocument();
    }

    await user.click(within(bar).getByRole("button", { name: "Delete selected" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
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
    await waitFor(() => expect(bodies).toEqual([{ ids: [other.id], action: "enable" }]));
  });

  it("refreshes the selection's models in one batch call and reports the result", async () => {
    // The third account fails upstream: the card counts it and names it with the reason, and it
    // alone stays selected; Try again runs the action on it.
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
    await waitFor(() => expect(bodies).toHaveLength(2));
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
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(within(bar).getByRole("button", { name: "Disable selected" })).toHaveFocus();
  });

  it("keeps the batch bar as it was while a batch runs, its close button out of the way", async () => {
    let release: () => void = () => {};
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
    await waitFor(() => expect(disable).toHaveAttribute("aria-busy", "true"));
    // The count stays (the bar keeps its width); the run is named for screen readers.
    const count = within(bar).getByText("1 selected");
    expect(within(count).getByText("Processing…")).toHaveClass("sr-only");
    // Out of sight and out of the tab order, in its own place.
    const clear = within(bar).getByRole("button", { name: "Clear selection", hidden: true });
    expect(clear).toHaveClass("invisible");
    expect(clear).toBeDisabled();
    release();
    await waitFor(() => expect(screen.queryByRole("toolbar")).not.toBeInTheDocument());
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
    // Merged or deleted elsewhere: Try again would only post an id that is gone.
    mockDb.accounts.splice(
      mockDb.accounts.findIndex((account) => account.email === DANA),
      1,
    );
    await queryClient.invalidateQueries();
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  it("says a sheet action's failure in the card when it lands after the sheet closed", async () => {
    let release: () => void = () => {};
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
    await waitFor(() => expect(refresh).toHaveAttribute("aria-busy", "true"));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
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
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(document.activeElement).toHaveAttribute("aria-label", "Select all"));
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
    // Deleted elsewhere (another tab, a merge): the next fetch no longer lists it.
    mockDb.accounts.splice(
      mockDb.accounts.findIndex((account) => account.email === DANA),
      1,
    );
    await queryClient.invalidateQueries();
    await waitFor(() => expect(within(table).queryByText(DANA_MASKED)).not.toBeInTheDocument());
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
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
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    // The refresh went through: the card no longer says it failed.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("spins the row menu while an account is deleted and says it once gone", async () => {
    let release: () => void = () => {};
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
    await waitFor(() => expect(more).toHaveAttribute("aria-busy", "true"));
    release();
    await expectAnnounced("The account was deleted.");
    await waitFor(() => expect(within(table).queryByText(DANA_MASKED)).not.toBeInTheDocument());
  });

  it("turns Refresh models off while no account is in rotation, as the sweep reads only those", async () => {
    mockDb.accounts = mockDb.accounts.map((account) => ({ ...account, enabled: false }));
    await renderAccounts();
    expect(screen.getByRole("button", { name: "Refresh models" })).toBeDisabled();
  });

  it("spins Refresh models while the sweep runs and reads out the result", async () => {
    let release: () => void = () => {};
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
    await waitFor(() => expect(button).toHaveAttribute("aria-busy", "true"));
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
    const header = main.querySelector('[data-slot="page-header-actions"]') as HTMLElement;
    // One refresh only (Refresh models); the list refetches on its own.
    const names = within(header)
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label") ?? button.textContent);
    expect(names).toEqual(["Refresh models", "Add account"]);
    //! On a phone every header action is an icon; its label stays its name.
    expect(within(header).getByText("Refresh models")).toHaveClass("sr-only");
    expect(within(header).getByText("Add account")).toHaveClass("sr-only");
    // The cards have no headers to click; the Sort by select stands in.
    expect(within(main).getByRole("button", { name: "Sort by: Default" })).toBeInTheDocument();
    expect(within(main).getByRole("button", { name: "Export" })).toBeInTheDocument();
  });

  it("puts Export at the end of the status tab row, not in the header", async () => {
    await renderAccounts();
    const main = screen.getByRole("main");
    const header = main.querySelector('[data-slot="page-header-actions"]') as HTMLElement;
    const names = within(header)
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label") ?? button.textContent);
    expect(names).toEqual(["Refresh models", "Add account"]);
    const toolbar = main.querySelector('[data-slot="accounts-toolbar"]') as HTMLElement;
    const exportButton = await within(toolbar).findByRole("button", { name: "Export" });
    // Outside the tablist, so the tabs keep their arrow-key order.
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
  /** 60 accounts more, u00@example.com up, every third one off. */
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
    await waitFor(() => expect(router.state.location.search).toMatchObject({ page: 2 }));
    await waitFor(() => expect(within(table).queryByText(DANA_MASKED)).not.toBeInTheDocument());
    expect(Object.fromEntries(pages.at(-1) ?? [])).toEqual({ page: "2", pageSize: "25" });
    // The tabs count every account, not the page's.
    expect(screen.getByRole("tab", { name: new RegExp(`^All.*${total}`) })).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /^Disabled/ }));
    await waitFor(() => expect(pages.at(-1)?.get("status")).toBe("disabled"));
    expect(pages.at(-1)?.has("page")).toBe(false);
    expect(wholeList).toBe(0);
  });

  it("asks once the typing pauses, not for every key", async () => {
    manyAccounts();
    const pages = capturePages();
    const { user } = await renderApp("/accounts?page=2");
    const table = await screen.findByRole("table", { name: "Accounts" });
    await waitFor(() => expect(bodyRows(table)).toHaveLength(25));
    const before = pages.length;
    await user.type(
      screen.getByRole("searchbox", { name: "Search email, nickname, notes or tags" }),
      "u4",
    );
    await waitFor(() => expect(bodyRows(table)).toHaveLength(10));
    const searches = pages.slice(before).map((page) => page.get("search"));
    expect(searches.filter(Boolean)).toEqual(["u4"]);
  });

  it("shows the last page for a page past the end", async () => {
    manyAccounts();
    await renderApp("/accounts?page=99");
    const table = await screen.findByRole("table", { name: "Accounts" });
    await waitFor(() => expect(bodyRows(table)).toHaveLength(mockDb.accounts.length - 50));
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
  });

  it("offers every matching account once the page is selected, and runs the batch on them", async () => {
    manyAccounts();
    const bodies = captureBodies("post", "/accounts/batch");
    const { user } = await renderApp("/accounts?q=example.com&pageSize=10&sort=account&order=desc");
    const table = await screen.findByRole("table", { name: "Accounts" });
    await waitFor(() => expect(bodyRows(table)).toHaveLength(10));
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
    await waitFor(() => expect(bodies).toHaveLength(1));
    const { ids } = bodies[0] as { ids: string[] };
    expect(new Set(ids).size).toBe(60);
    expect(ids.every((id) => id.startsWith("many-"))).toBe(true);
  });

  it("offers no select-all while the rows of the previous filter are still shown", async () => {
    manyAccounts();
    let release = () => {};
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
    await waitFor(() => expect(router.state.location.search).toMatchObject({ status: "disabled" }));
    expect(screen.queryByText(/on this page are selected/)).not.toBeInTheDocument();
    release();
  });

  it("offers the rest of a filter whatever is selected outside it", async () => {
    manyAccounts();
    const { user } = await renderApp("/accounts?q=example.com&pageSize=10&status=active");
    const table = await screen.findByRole("table", { name: "Accounts" });
    await waitFor(() => expect(bodyRows(table)).toHaveLength(10));
    const selectPage = within(table).getByRole("checkbox", { name: "Select all" });
    await user.click(selectPage);
    await waitFor(() => expect(selectPage).toBeChecked());
    await user.click(screen.getByRole("tab", { name: /^Disabled/ }));
    await waitFor(() => expect(selectPage).not.toBeChecked());
    await user.click(selectPage);
    await user.click(await screen.findByRole("button", { name: "Select all 20 that match" }));
    expect(await screen.findByText("30 selected")).toBeInTheDocument();
    expect(screen.queryByText(/on this page are selected/)).not.toBeInTheDocument();
  });

  it("drops a selected account of another page once it is gone, and only that one", async () => {
    manyAccounts();
    const { table, user, queryClient } = await renderAccounts("/accounts?pageSize=10");
    await user.click(within(table).getByRole("checkbox", { name: "Select all" }));
    await user.click(
      screen.getByRole("button", { name: `Select all ${mockDb.accounts.length} accounts` }),
    );
    const all = mockDb.accounts.length;
    expect(await screen.findByText(`${all} selected`)).toBeInTheDocument();
    mockDb.accounts = mockDb.accounts.filter((account) => account.id !== "many-55");
    await queryClient.invalidateQueries();
    expect(await screen.findByText(`${all - 1} selected`)).toBeInTheDocument();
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
    await waitFor(() => expect(within(sheet).getByText("Disabled")).toBeInTheDocument());
    expect(within(table).queryByText(DANA_MASKED)).not.toBeInTheDocument();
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
    await waitFor(() => expect(bodyRows(table)).toHaveLength(2));
    const danaRow = bodyRows(table).find((row) => within(row).queryByText(DANA_MASKED));
    if (!danaRow) throw new Error("dana row missing");
    // Two tags show, the third folds into +1.
    expect(within(danaRow).getByText("Team-A")).toBeInTheDocument();
    expect(within(danaRow).getByText("backup")).toBeInTheDocument();
    expect(within(danaRow).getByText("+1")).toBeInTheDocument();
    expect(within(danaRow).getByText("1 more tag: ci")).toHaveClass("sr-only");

    await user.click(screen.getByRole("button", { name: "Tag: Team-A" }));
    await user.click(await screen.findByRole("menuitemradio", { name: /^All/ }));
    await waitFor(() => expect(bodyRows(table)).toHaveLength(mockDb.accounts.length));
    expect(router.state.location.search).not.toHaveProperty("tag");
  });

  it("puts a card's tags on a line of their own, under the status and plan line", async () => {
    tagFixtures();
    const { list } = await renderCards();
    const card = within(list)
      .getAllByRole("listitem")
      .find((item) => within(item).queryByText(DANA_MASKED));
    if (!card) throw new Error("dana card missing");
    const meta = card.querySelector('[data-slot="list-card-meta"]') as HTMLElement;
    const tags = card.querySelector('[data-slot="account-tags"]') as HTMLElement;
    // The meta line keeps its text for the nickname, plan and sign-in method.
    expect(meta).not.toContainElement(tags);
    expect(meta.compareDocumentPosition(tags) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Room for all three tags on their own line.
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
    // The tag reads quoted in the menu, so the menu never shows two All rows.
    const tagRow = screen.getByRole("menuitemradio", { name: /^“All”/ });
    expect(allRow).toHaveAttribute("aria-checked", "true");
    expect(tagRow).toHaveAttribute("aria-checked", "false");
    await user.click(tagRow);
    await waitFor(() => expect(router.state.location.search).toMatchObject({ tag: "all" }));
    await waitFor(() => expect(bodyRows(table)).toHaveLength(1));
    // The picked tag is quoted, so the trigger never reads like the unfiltered state.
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
    await waitFor(() => expect(bodyRows(table)).toHaveLength(1));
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
    await waitFor(() => expect(screen.queryByText(/ selected$/)).not.toBeInTheDocument());
    await waitFor(() => expect(within(table).getAllByText("vip")).toHaveLength(2));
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
