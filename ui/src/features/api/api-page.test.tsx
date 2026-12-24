import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { describe, expect, it, vi } from "vitest";
import { queryKeys } from "@/lib/api/query-keys";
import { mockDb } from "@/lib/mocks/db";
import { apiUrl } from "@/lib/mocks/http";
import { mockServer } from "@/lib/mocks/node";
import {
  actionError,
  copyTextMock,
  expectAnnounced,
  gate,
  keysTable,
  noActionError,
  renderPage,
  row,
  scopeRadio,
  sent,
  setUpApiPage,
  toAccessStep,
} from "@/test/api-page";
import { pasteText } from "@/test/dom";
import { renderWithProviders } from "@/test/render";
import { endOfLocalDay, expiryInDays } from "./api-key-form";
import { ApiPage } from "./api-page";

vi.mock("@/lib/clipboard", () => ({ copyText: vi.fn() }));

setUpApiPage();

describe("ApiPage", () => {
  it("lists the seeded keys with masked values and flags the limit-reached key", async () => {
    await renderPage();
    const table = keysTable();
    for (const apiKey of mockDb.apiKeys) {
      expect(within(table).getByText(apiKey.keyMasked)).toBeInTheDocument();
      if (apiKey.key !== apiKey.keyMasked) {
        expect(screen.queryByText(apiKey.key, { exact: false })).not.toBeInTheDocument();
      }
    }
    expect(within(row("ci-runner")).getByText("Limit reached")).toBeInTheDocument();
    expect(within(row("team-a")).queryByText("Limit reached")).not.toBeInTheDocument();
    expect(within(table).getAllByText("Limit reached")).toHaveLength(1);
    expect(within(table).getByText("Unnamed key")).toBeInTheDocument();
  });

  it("points key holders at the public link while it is live", async () => {
    mockDb.tunnel.pinned = { enabled: true, state: "running", url: "https://kiro.tail1234.ts.net" };
    const { user } = await renderPage();
    await user.click(screen.getByRole("button", { name: "Create API key" }));
    const dialog = await screen.findByRole("dialog");
    await toAccessStep(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "Create API key" }));
    const panel = await screen.findByTestId("created-key-panel");
    await waitFor(async () => {
      await user.click(within(panel).getByRole("button", { name: "Copy usage page link" }));
      expect(copyTextMock).toHaveBeenLastCalledWith("https://kiro.tail1234.ts.net/user");
    });
  });

  it("creates a key and shows the full key once, ready to copy", async () => {
    const { user } = await renderPage();
    await user.click(screen.getByRole("button", { name: "Create API key" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Step 1 of 2 · Basics")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    await pasteText(user, name, "  laptop  ");
    const form = name.closest("form");
    if (!form) throw new Error("no form");
    fireEvent.submit(form);
    expect(within(dialog).getByText("Step 2 of 2 · Access")).toBeInTheDocument();
    expect(within(dialog).getByRole("combobox", { name: "Routing mode" })).toHaveFocus();
    await user.click(within(dialog).getByRole("button", { name: "Back" }));
    expect(within(dialog).getByRole("textbox", { name: "Name" })).toHaveValue("  laptop  ");
    expect(within(dialog).getByRole("button", { name: "Next" })).toHaveFocus();
    expect(sent("POST", "/api-keys")).toHaveLength(0);
    await toAccessStep(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "Create API key" }));

    const panel = await screen.findByTestId("created-key-panel");
    const created = mockDb.apiKeys.at(-1);
    expect(created?.name).toBe("laptop");
    expect(created?.key).toMatch(/^sk-[0-9a-f]{64}$/);
    const key = created?.key ?? "";
    expect(within(panel).getByText(`${key.slice(0, 6)}****${key.slice(-4)}`)).toBeInTheDocument();
    expect(within(panel).queryByText(key)).not.toBeInTheDocument();
    expect(sent("POST", "/api-keys")[0]?.body).toEqual({
      name: "laptop",
      enabled: true,
      tokenLimit: 0,
      creditLimit: 0,
      callLimit: 0,
      accountIds: [],
      accountTags: [],
      allowedModels: [],
      rpmLimit: 0,
      expiresAt: 0,
      routingMode: "inherit",
    });

    await user.click(within(panel).getByRole("button", { name: "Copy new API key" }));
    expect(copyTextMock).toHaveBeenCalledWith(created?.key);
    await user.click(within(panel).getByRole("button", { name: "Copy usage page link" }));
    expect(copyTextMock).toHaveBeenCalledWith(`${window.location.origin}/user`);

    await user.click(within(panel).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByTestId("created-key-panel")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create API key" })).toHaveFocus();
  });

  it("rejects a fractional token limit without sending a request", async () => {
    const { user } = await renderPage();
    await user.click(screen.getByRole("button", { name: "Create API key" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("tab")).not.toBeInTheDocument();
    const tokenLimit = within(dialog).getByRole("textbox", { name: "Token limit" });
    await user.clear(tokenLimit);
    await user.type(tokenLimit, "1.5");
    expect(tokenLimit).toHaveValue("15");
    await user.clear(tokenLimit);
    await user.click(tokenLimit);
    await user.paste("1.5");
    await user.click(within(dialog).getByRole("button", { name: "Next" }));
    const error = await within(dialog).findByText("Token limit must be a whole number, 0 or more.");
    expect(within(dialog).getByText("Step 1 of 2 · Basics")).toBeInTheDocument();
    expect(tokenLimit).toHaveAttribute("aria-invalid", "true");
    expect(tokenLimit).toHaveFocus();
    expect(tokenLimit.getAttribute("aria-describedby")?.split(" ")).toContain(error.id);
    const creditLimit = within(dialog).getByRole("textbox", { name: "Credit limit" });
    expect(creditLimit).not.toHaveAttribute("aria-invalid", "true");
    expect(creditLimit.getAttribute("aria-describedby") ?? "").not.toContain(error.id);
    expect(sent("POST", "/api-keys")).toHaveLength(0);
  });

  it("shows a server error inside the dialog", async () => {
    const { user } = await renderPage();
    const existing = mockDb.apiKeys[3]?.key ?? "";
    await user.click(screen.getByRole("button", { name: "Create API key" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(
      within(dialog).getByRole("textbox", { name: "Custom key (optional)" }),
      existing,
    );
    await toAccessStep(user, dialog);
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
    await user.click(within(dialog).getByRole("button", { name: "Create API key" }));
    expect(await within(dialog).findByText("This API key already exists.")).toBeInTheDocument();
    expect(screen.queryByTestId("created-key-panel")).not.toBeInTheDocument();
    expect(scrolled.mock.contexts).toContain(within(dialog).getByRole("alert"));
    scrolled.mockRestore();
  });

  it("copies the full key of a row from GET /api-keys/{id}", async () => {
    const { user } = await renderPage();
    const teamA = mockDb.apiKeys[0];
    await user.click(within(keysTable()).getByRole("button", { name: "Copy API key team-a" }));
    await waitFor(() => {
      expect(copyTextMock).toHaveBeenCalledTimes(1);
    });
    expect(await copyTextMock.mock.calls[0]?.[0]).toBe(teamA.key);
    expect(sent("GET", `/api-keys/${teamA.id}`)).toHaveLength(1);
  });

  it("disables a key with PUT {enabled:false} and no confirm", async () => {
    const { user } = await renderPage();
    const teamA = mockDb.apiKeys[0];
    await user.click(within(keysTable()).getByRole("button", { name: "Actions for team-a" }));
    await user.click(await screen.findByRole("menuitem", { name: "Disable" }));
    await waitFor(() => {
      expect(sent("PUT", `/api-keys/${teamA.id}`)).toHaveLength(1);
    });
    expect(sent("PUT", `/api-keys/${teamA.id}`)[0]?.body).toEqual({ enabled: false });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("says Disabling… in the row while it runs, then Disabled", async () => {
    const put = gate();
    mockServer.use(
      http.put(apiUrl("/api-keys/:id"), async () => {
        await put.wait();
      }),
    );
    const { user } = await renderPage();
    await user.click(within(keysTable()).getByRole("button", { name: "Actions for team-a" }));
    await user.click(await screen.findByRole("menuitem", { name: "Disable" }));
    expect(await within(row("team-a")).findByText("Disabling…")).toBeInTheDocument();
    put.release();
    expect(await within(row("team-a")).findByText("Disabled")).toBeInTheDocument();
    expect(within(row("team-a")).queryByText("Disabling…")).not.toBeInTheDocument();
    await expectAnnounced("The API key was disabled.");
  });

  it("shows a failed disable in the card, and Try again sends it again", async () => {
    let fail = true;
    mockServer.use(
      http.put(apiUrl("/api-keys/:id"), () =>
        fail ? HttpResponse.json({ error: "boom" }, { status: 500 }) : undefined,
      ),
    );
    const { user } = await renderPage();
    const teamA = mockDb.apiKeys[0];
    await user.click(within(keysTable()).getByRole("button", { name: "Actions for team-a" }));
    await user.click(await screen.findByRole("menuitem", { name: "Disable" }));
    const notice = await actionError();
    expect(within(row("team-a")).getByText("Enabled")).toBeInTheDocument();
    fail = false;
    await user.click(within(notice).getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(sent("PUT", `/api-keys/${teamA.id}`)).toHaveLength(2);
    });
    expect(await within(row("team-a")).findByText("Disabled")).toBeInTheDocument();
    noActionError();
    expect(document.activeElement).toHaveAccessibleName("Actions for team-a");
  });

  it("drops a failed action's notice once its key is deleted elsewhere", async () => {
    mockServer.use(
      http.put(apiUrl("/api-keys/:id"), () =>
        HttpResponse.json({ error: "boom" }, { status: 500 }),
      ),
    );
    const { user, queryClient } = await renderPage();
    await user.click(within(keysTable()).getByRole("button", { name: "Actions for team-a" }));
    await user.click(await screen.findByRole("menuitem", { name: "Disable" }));
    await actionError();
    mockDb.apiKeys = mockDb.apiKeys.filter((apiKey) => apiKey.name !== "team-a");
    await queryClient.invalidateQueries({ queryKey: queryKeys.apiKeys.all });
    await waitFor(() => {
      expect(within(keysTable()).queryByText("team-a")).toBeNull();
    });
    noActionError();
  });

  it("keeps a key whose delete failed and says so until it is closed", async () => {
    mockServer.use(
      http.delete(apiUrl("/api-keys/:id"), () =>
        HttpResponse.json({ error: "boom" }, { status: 500 }),
      ),
    );
    const { user } = await renderPage();
    await user.click(within(keysTable()).getByRole("button", { name: "Actions for team-a" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    const confirm = await screen.findByRole("alertdialog");
    await user.click(within(confirm).getByRole("button", { name: "Delete" }));
    const notice = await actionError();
    expect(row("team-a")).toBeInTheDocument();
    await user.click(within(notice).getByRole("button", { name: "Close" }));
    noActionError();
    expect(document.activeElement).toHaveAccessibleName("Actions for team-a");
  });

  it("says Resetting… in the usage while a reset runs", async () => {
    const post = gate();
    const teamA = mockDb.apiKeys[0];
    mockServer.use(
      http.post(apiUrl("/api-keys/:id/reset-usage"), async () => {
        await post.wait();
      }),
    );
    const { user } = await renderPage();
    await user.click(within(keysTable()).getByRole("button", { name: "Actions for team-a" }));
    await user.click(await screen.findByRole("menuitem", { name: "Reset usage" }));
    expect(await within(row("team-a")).findByText("Resetting…")).toBeInTheDocument();
    post.release();
    await waitFor(() => {
      expect(sent("POST", `/api-keys/${teamA.id}/reset-usage`)).toHaveLength(1);
    });
    await waitFor(() => {
      expect(within(row("team-a")).queryByText("Resetting…")).not.toBeInTheDocument();
    });
  });

  it("resets usage without a confirm", async () => {
    const { user } = await renderPage();
    const teamA = mockDb.apiKeys[0];
    await user.click(within(keysTable()).getByRole("button", { name: "Actions for team-a" }));
    await user.click(await screen.findByRole("menuitem", { name: "Reset usage" }));
    await waitFor(() => {
      expect(sent("POST", `/api-keys/${teamA.id}/reset-usage`)).toHaveLength(1);
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(await screen.findByText("The key's usage was reset.")).toBeInTheDocument();
  });

  it("regenerates a key only after the confirm and shows the new key once", async () => {
    const { user } = await renderPage();
    const teamA = mockDb.apiKeys[0];
    const oldKey = teamA.key;
    const path = `/api-keys/${teamA.id}/regenerate`;
    const openConfirm = async () => {
      await user.click(within(keysTable()).getByRole("button", { name: "Actions for team-a" }));
      await user.click(await screen.findByRole("menuitem", { name: "Regenerate key" }));
      return screen.findByRole("alertdialog");
    };

    let confirm = await openConfirm();
    expect(within(confirm).getByText("Regenerate team-a?")).toBeInTheDocument();
    expect(
      within(confirm).getByText(/The current key stops working right away/),
    ).toBeInTheDocument();
    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(sent("POST", path)).toHaveLength(0);
    expect(mockDb.apiKeys[0]?.key).toBe(oldKey);

    confirm = await openConfirm();
    await user.click(within(confirm).getByRole("button", { name: "Regenerate key" }));
    const panel = await screen.findByTestId("created-key-panel");
    expect(sent("POST", path)).toHaveLength(1);
    const newKey = mockDb.apiKeys[0]?.key ?? "";
    expect(newKey).toMatch(/^sk-[0-9a-f]{64}$/);
    expect(newKey).not.toBe(oldKey);
    expect(
      within(panel).getByText(`${newKey.slice(0, 6)}****${newKey.slice(-4)}`),
    ).toBeInTheDocument();
    expect(mockDb.apiKeys[0]).toMatchObject({
      id: teamA.id,
      name: "team-a",
      tokensUsed: 1_874_210,
    });

    await user.click(within(panel).getByRole("button", { name: "Copy new API key" }));
    expect(copyTextMock).toHaveBeenCalledWith(newKey);
    await user.click(within(panel).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByTestId("created-key-panel")).not.toBeInTheDocument();
    expect(screen.queryByText(newKey)).not.toBeInTheDocument();
  });

  it("binds a key to picked accounts (search, masked under privacy)", async () => {
    const { user } = renderWithProviders(<ApiPage />, { privacy: true });
    await screen.findAllByText("team-a");
    const dana = mockDb.accounts[0];
    await user.click(screen.getByRole("button", { name: "Create API key" }));
    const dialog = await screen.findByRole("dialog");
    await toAccessStep(user, dialog);
    await user.click(scopeRadio(dialog, "Accounts", "Only selected"));

    await user.click(within(dialog).getByRole("button", { name: "Create API key" }));
    expect(
      await within(dialog).findByText("Pick at least one account or tag, or choose All accounts."),
    ).toBeInTheDocument();
    const search = within(dialog).getByRole("searchbox", { name: "Search accounts" });
    expect(search).toHaveFocus();
    expect(sent("POST", "/api-keys")).toHaveLength(0);

    await pasteText(user, search, "whitfield");
    expect(within(dialog).getByText("No matches")).toBeInTheDocument();
    await user.clear(search);
    await pasteText(user, search, "team primary");
    const option = within(dialog).getByRole("checkbox", { name: /da\*\*\*@no\*\*\*\.com/ });
    expect(within(dialog).queryByText(dana.email, { exact: false })).not.toBeInTheDocument();
    await user.click(option);
    expect(option).toBeChecked();
    expect(
      within(dialog).getByText(`1 of ${String(mockDb.accounts.length)} selected`),
    ).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Create API key" }));
    await screen.findByTestId("created-key-panel");
    expect(sent("POST", "/api-keys")[0]?.body).toMatchObject({ accountIds: [dana.id] });
    expect(mockDb.apiKeys.at(-1)?.accountIds).toEqual([dana.id]);
    expect(await within(keysTable()).findByText("1 account")).toBeInTheDocument();
  });

  it("saves a key's tags, models, RPM limit, expiry and routing mode, and shows them", async () => {
    const [first, second] = mockDb.accounts;
    first.tags = ["team-eu"];
    second.tags = ["Team-EU", "ops"];
    const { user } = await renderPage();
    await user.click(screen.getByRole("button", { name: "Create API key" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "scoped");
    await user.click(within(dialog).getByRole("button", { name: /^Expires/ }));
    await user.click(await screen.findByRole("button", { name: "In 7 days" }));
    expect(within(dialog).getByRole("button", { name: /^Expires/ })).not.toHaveTextContent(
      "Never expires",
    );
    const rpm = within(dialog).getByRole("textbox", { name: "Requests per minute" });
    await user.clear(rpm);
    await user.type(rpm, "30");
    await user.click(within(dialog).getByRole("button", { name: "Next" }));
    await user.click(scopeRadio(dialog, "Accounts", "Only selected"));
    await user.click(within(dialog).getByRole("checkbox", { name: /team-eu/ }));
    expect(
      within(dialog).getByText(`2 of ${String(mockDb.accounts.length)} accounts in scope`),
    ).toBeInTheDocument();
    await user.click(scopeRadio(dialog, "Allowed models", "Only selected"));
    await user.click(within(dialog).getByRole("button", { name: "Create API key" }));
    expect(
      await within(dialog).findByText("Pick at least one model, or choose Every model."),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("searchbox", { name: "Search models" })).toHaveFocus();
    await user.click(await within(dialog).findByRole("checkbox", { name: "claude-haiku-4.5" }));
    await user.click(within(dialog).getByRole("checkbox", { name: "auto" }));
    await user.click(within(dialog).getByRole("combobox", { name: "Routing mode" }));
    await user.click(await screen.findByRole("option", { name: "Reset first" }));
    await user.click(within(dialog).getByRole("button", { name: "Create API key" }));

    await screen.findByTestId("created-key-panel");
    expect(sent("POST", "/api-keys")[0]?.body).toMatchObject({
      name: "scoped",
      accountIds: [],
      accountTags: ["team-eu"],
      allowedModels: ["claude-haiku-4.5", "auto"],
      rpmLimit: 30,
      expiresAt: expiryInDays(7),
      routingMode: "reset_first",
    });
    const created = row("scoped");
    expect(within(created).getByText("team-eu")).toBeInTheDocument();
    expect(within(created).getByText("2 models")).toBeInTheDocument();
    expect(within(created).getByText("30/min")).toBeInTheDocument();
    expect(within(created).getByText("Reset first")).toBeInTheDocument();
    expect(within(created).getByText("Enabled")).toBeInTheDocument();
  }, 15_000);

  it("shows Expired for a key past its expiry and warns before saving a past time", async () => {
    const local = mockDb.apiKeys[3];
    local.expiresAt = Math.floor(Date.now() / 1000) - 60;
    const { user } = await renderPage();
    const expiredRow = row("local-dev");
    expect(within(expiredRow).getByText("Expired")).toBeInTheDocument();
    expect(within(expiredRow).queryByText("Enabled")).not.toBeInTheDocument();
    expect(within(row("team-a")).queryByText("Expired")).not.toBeInTheDocument();

    await user.click(within(keysTable()).getByRole("button", { name: "Actions for local-dev" }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText("This time has passed: clients get 401 as soon as you save."),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: /^Expires/ }));
    await user.click(await screen.findByRole("button", { name: "Never" }));
    expect(within(dialog).getByRole("button", { name: /^Expires/ })).toHaveTextContent(
      "Never expires",
    );
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(sent("PUT", `/api-keys/${local.id}`)).toHaveLength(1);
    });
    expect(sent("PUT", `/api-keys/${local.id}`)[0]?.body).toMatchObject({ expiresAt: 0 });
    expect(await within(dialog).findByRole("button", { name: "Saved" })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(await within(row("local-dev")).findByText("Enabled")).toBeInTheDocument();
  });

  it("picks an expiry day from the calendar, which ends with that day", async () => {
    const { user } = await renderPage();
    await user.click(screen.getByRole("button", { name: "Create API key" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: /^Expires/ }));
    await user.click(await screen.findByRole("button", { name: "Next month" }));
    const now = new Date();
    const day = new Date(now.getFullYear(), now.getMonth() + 1, 15);
    const label = new Intl.DateTimeFormat("en-US", { dateStyle: "full" }).format(day);
    await user.click(await screen.findByRole("button", { name: label }));
    await toAccessStep(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "Create API key" }));
    await screen.findByTestId("created-key-panel");
    expect(sent("POST", "/api-keys")[0]?.body).toMatchObject({ expiresAt: endOfLocalDay(day) });
  });
});
