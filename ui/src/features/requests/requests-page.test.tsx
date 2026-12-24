import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { mockDb } from "@/lib/mocks/db";
import { maskEmailsInText } from "@/lib/privacy";
import { renderApp } from "@/test/render";
// Preload the lazy account sheet: a cold import took over 5s on CI and failed the test.
import "@/features/accounts/account-detail-sheet";
import {
  bodyRows,
  last,
  recordRequests,
  setUpRequestsPage,
  statusTabs,
  waitForRows,
} from "@/test/requests-page";

setUpRequestsPage();

describe("RequestsPage", () => {
  it("renders the first 25 rows and the page info", async () => {
    const seen = recordRequests();
    await renderApp("/requests");
    await waitForRows();
    expect(screen.getByRole("heading", { name: "Requests" })).toBeInTheDocument();
    expect(screen.getByText("1–25 of 320")).toBeInTheDocument();
    const params = last(seen);
    expect(params.get("page")).toBe("1");
    expect(params.get("pageSize")).toBe("25");
    expect(params.get("sort")).toBe("time");
    expect(params.get("order")).toBe("desc");
    expect(params.has("search")).toBe(false);
    expect(params.has("status")).toBe(false);
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
  });

  it("debounces the search by 250 ms, resets the page and keeps the search out of the URL", async () => {
    const seen = recordRequests();
    const { router } = await renderApp("/requests?page=2");
    await waitForRows();
    expect(last(seen).get("page")).toBe("2");

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search requests" }), {
      target: { value: "  sonnet " },
    });
    act(() => {
      vi.advanceTimersByTime(249);
    });
    expect(last(seen).has("search")).toBe(false);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    vi.useRealTimers();

    await waitFor(() => {
      expect(last(seen).get("search")).toBe("sonnet");
    });
    expect(last(seen).get("page")).toBe("1");
    await waitFor(() => {
      expect(router.state.location.search).toEqual({});
    });
    expect(router.state.location.href).toBe("/requests");
    expect(seen.every((params) => params.get("search") !== "  sonnet ")).toBe(true);
  });

  it("sends a key-like search to the server and keeps it in the box", async () => {
    const seen = recordRequests();
    await renderApp("/requests");
    await waitForRows();

    const key = "sk-live-0123456789abcdefghijklmn";
    fireEvent.change(screen.getByRole("searchbox", { name: "Search requests" }), {
      target: { value: key },
    });
    await waitFor(() => {
      expect(last(seen).get("search")).toBe(key);
    });
    expect(screen.getByRole("searchbox", { name: "Search requests" })).toHaveValue(key);
  });

  it("never puts a custom key typed slowly into the URL or the history, at any length", async () => {
    const seen = recordRequests();
    const { router } = await renderApp("/requests?status=failed");
    await waitForRows();
    const box = screen.getByRole("searchbox", { name: "Search requests" });
    const hrefs = new Set<string>();
    const stop = router.subscribe("onResolved", () => {
      hrefs.add(router.state.location.href);
    });
    const historyBefore = window.history.length;

    const key = "teamalphasecretvalue2026";
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    for (let length = 1; length <= key.length; length += 1) {
      fireEvent.change(box, { target: { value: key.slice(0, length) } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600);
      });
      hrefs.add(router.state.location.href);
      hrefs.add(window.location.href);
    }
    vi.useRealTimers();
    stop();

    await waitFor(() => {
      expect(last(seen).get("search")).toBe(key);
    });
    expect(seen.some((params) => params.get("search") === "team")).toBe(true);
    for (const href of hrefs) {
      expect(decodeURIComponent(href)).not.toContain("tea");
      expect(href).not.toContain("search");
    }
    expect(router.state.location.search).toEqual({ status: "failed" });
    expect(window.history.length).toBe(historyBefore);
  });

  it("takes the search from a pasted link once, then cleans it off the URL", async () => {
    const seen = recordRequests();
    const { router } = await renderApp("/requests?search=teamalphasecret&status=failed");
    await waitFor(() => {
      expect(last(seen).get("search")).toBe("teamalphasecret");
    });
    expect(seen.every((params) => params.get("search") === "teamalphasecret")).toBe(true);
    await waitFor(() => {
      expect(router.state.location.search).toEqual({ status: "failed" });
    });
    expect(router.state.location.href).not.toContain("teamalpha");
    expect(screen.getByRole("searchbox", { name: "Search requests" })).toHaveValue(
      "teamalphasecret",
    );
  });

  it("counts each status in its tab, as Accounts does", async () => {
    await renderApp("/requests");
    await waitForRows();
    const failed = mockDb.requests.filter((record) => !record.success).length;
    const tabs = statusTabs();
    await waitFor(() => {
      expect(within(tabs).getByRole("tab", { name: /^All/ })).toHaveTextContent(
        String(mockDb.requests.length),
      );
    });
    expect(within(tabs).getByRole("tab", { name: /^Succeeded/ })).toHaveTextContent(
      String(mockDb.requests.length - failed),
    );
    expect(within(tabs).getByRole("tab", { name: /^Failed/ })).toHaveTextContent(String(failed));
  });

  it("lists the refused replies in their own tab, and says so on the row and in the sheet", async () => {
    const seen = recordRequests();
    const { user, router } = await renderApp("/requests");
    await waitForRows();
    const refused = mockDb.requests.filter((record) => record.stopReason === "refusal");
    const tabs = statusTabs();
    const tab = within(tabs).getByRole("tab", { name: /^Refused/ });
    await waitFor(() => {
      expect(tab).toHaveTextContent(String(refused.length));
    });
    await user.click(tab);
    await waitFor(() => {
      expect(last(seen).get("status")).toBe("refused");
    });
    expect(router.state.location.search).toEqual({ status: "refused" });
    await waitFor(() => {
      expect(screen.getAllByRole("button", { name: /^Request details/ })).toHaveLength(
        Math.min(refused.length, 25),
      );
    });
    const [row] = screen.getAllByRole("button", { name: /^Request details/ });
    await user.click(row);
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("Stop reason").parentElement).toHaveTextContent("Refused");
  });

  it("says when the fallback model answered for one that refused", async () => {
    mockDb.requests[0] = { ...mockDb.requests[0], refusedModel: "claude-opus-5.5" };
    const { user } = await renderApp("/requests");
    await waitForRows();
    await user.click(screen.getAllByRole("button", { name: /^Request details/ })[0]);
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("Fallback").parentElement).toHaveTextContent(
      "Asked after claude-opus-5.5 refused",
    );
  });

  it("filters by failed status", async () => {
    const seen = recordRequests();
    const { user, router } = await renderApp("/requests");
    await waitForRows();
    const tabs = statusTabs();
    await waitFor(() => {
      expect(within(tabs).getByRole("tab", { name: /^Failed/ })).toBeEnabled();
    });
    expect(within(tabs).getByRole("tab", { name: /^All/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await user.click(within(tabs).getByRole("tab", { name: /^Failed/ }));
    await waitFor(() => {
      expect(last(seen).get("status")).toBe("failed");
    });
    expect(router.state.location.search).toEqual({ status: "failed" });
    expect(within(tabs).getByRole("tab", { name: /^Failed/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await waitFor(() => {
      for (const row of bodyRows()) expect(within(row).getByText(/^Failed/)).toBeInTheDocument();
    });
  });

  it("sorts from the Sort by select as a header click would", async () => {
    const seen = recordRequests();
    const { user, router } = await renderApp("/requests?page=2");
    await waitForRows();
    await user.click(screen.getByRole("button", { name: "Sort by: Time" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Credits" }));
    await waitFor(() => {
      expect(last(seen).get("sort")).toBe("credits");
    });
    expect(last(seen).get("order")).toBe("asc");
    expect(router.state.location.search).toEqual({ sort: "credits", order: "asc" });
    expect(screen.getByRole("button", { name: "Sort by: Credits" })).toBeInTheDocument();
  });

  it("sorts on the server and toggles the order on a second click", async () => {
    const seen = recordRequests();
    const { user, router } = await renderApp("/requests?page=2");
    await waitForRows();

    await user.click(screen.getByRole("button", { name: "Tokens" }));
    await waitFor(() => {
      expect(last(seen).get("sort")).toBe("tokens");
    });
    expect(last(seen).get("order")).toBe("asc");
    expect(last(seen).get("page")).toBe("1");
    expect(router.state.location.search).toEqual({ sort: "tokens", order: "asc" });

    await user.click(screen.getByRole("button", { name: "Tokens" }));
    await waitFor(() => {
      expect(last(seen).get("order")).toBe("desc");
    });
    expect(last(seen).get("sort")).toBe("tokens");
  });

  it("writes the next page to the URL", async () => {
    const { user, router } = await renderApp("/requests");
    await waitForRows();
    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(router.state.location.search).toEqual({ page: 2 });
    });
    expect(await screen.findByText("26–50 of 320")).toBeInTheDocument();
  });

  it("changes the page size from the Rows select at the end of the filter row", async () => {
    const seen = recordRequests();
    const { user, router } = await renderApp("/requests?page=2");
    await waitForRows();
    await user.click(screen.getByRole("button", { name: "Rows: 25" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "50" }));
    await waitFor(() => {
      expect(router.state.location.search).toEqual({ pageSize: 50 });
    });
    await waitFor(() => {
      expect(last(seen).get("pageSize")).toBe("50");
    });
    expect(last(seen).get("page")).toBe("1");
    await waitForRows(50);
  });

  it("renders a deep-linked page and page size directly", async () => {
    const seen = recordRequests();
    await renderApp("/requests?page=3&pageSize=50");
    await waitForRows(50);
    expect(screen.getByText("101–150 of 320")).toBeInTheDocument();
    expect(seen).toHaveLength(1);
    expect(last(seen).get("page")).toBe("3");
    expect(last(seen).get("pageSize")).toBe("50");
  });

  it("shows a dash for the account and model of an auth failure", async () => {
    await renderApp("/requests");
    await waitForRows();
    const row = bodyRows().find((candidate) =>
      within(candidate).queryByText("Invalid or missing API key"),
    );
    if (!row) throw new Error("auth failure row missing");
    const cells = within(row).getAllByRole("cell");
    expect(within(cells[0]).getByText("Failed 401")).toHaveClass("sr-only");
    expect(cells[1]).toHaveTextContent(/^—/);
    expect(cells[2]).toHaveTextContent(/^—$/);
    expect(within(cells[7]).getByText("Authentication · 401")).toBeInTheDocument();
  });

  it("drops the Status and Endpoint columns, and still sorts by status", async () => {
    const seen = recordRequests();
    const { user } = await renderApp("/requests");
    await waitForRows();
    for (const [index, row] of bodyRows().entries()) {
      const node = row.querySelector("[data-slot=request-status]");
      const { success, errorType } = mockDb.requests[index];
      const answered = errorType === "refusal" ? "Refused by the model" : "Succeeded";
      expect(node).toHaveTextContent(success ? answered : /^Failed/);
    }
    await user.click(screen.getByRole("button", { name: "Sort by: Time" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Status" }));
    await waitFor(() => {
      expect(last(seen).get("sort")).toBe("status");
    });
  });

  it("folds the API key and the narrow columns into their neighbours on narrower lists", async () => {
    await renderApp("/requests");
    await waitForRows();
    const header = (name: string) => screen.getByRole("columnheader", { name: new RegExp(name) });
    expect(header("API key")).toHaveClass("hidden", "@[68rem]/requests:table-cell");
    expect(header("Duration")).toHaveClass("hidden", "@4xl/requests:table-cell");
    expect(header("Error")).toHaveClass("hidden", "@4xl/requests:table-cell");
    const row = bodyRows().find((candidate) => within(candidate).queryAllByText(/^sk-/).length);
    if (!row) throw new Error("no row with an API key");
    const cells = within(row).getAllByRole("cell");
    expect(within(cells[2]).getByText(/^sk-/)).toHaveClass("@[68rem]/requests:hidden");
    expect(cells[5].querySelector("[data-slot=duration]")?.parentElement).toHaveClass(
      "@4xl/requests:hidden",
    );

    const failed = mockDb.requests
      .slice(0, 25)
      .find((record) => !record.success && record.errorType);
    if (!failed) throw new Error("no failed row with a category");
    const failedRow = bodyRows()[mockDb.requests.indexOf(failed)];
    const time = within(failedRow).getAllByRole("cell")[0];
    expect(time.querySelector("[data-slot=error-type]")).toHaveClass("@4xl/requests:hidden");
  });

  it("renders each request as a list row for narrow containers", async () => {
    await renderApp("/requests");
    await waitForRows();
    const list = screen.getByRole("list", { name: "Requests" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(25);
    const failed = mockDb.requests
      .slice(0, 25)
      .find((record) => !record.success && record.message && record.inTokens === 0);
    if (!failed?.message) throw new Error("no failed row with a message");
    const item = within(list).getAllByRole("listitem")[mockDb.requests.indexOf(failed)];
    expect(item).toHaveTextContent(maskEmailsInText(failed.message));
    expect(item.querySelector("[data-slot=token-figures]")).toBeNull();
    expect(within(item).getByText(/^Failed/)).toHaveClass("sr-only");
    const success = mockDb.requests.slice(0, 25).findIndex((record) => record.success);
    const card = within(list).getAllByRole("listitem")[success];
    expect(card.querySelector("[data-slot=token-bar]")).not.toBeNull();
    expect(within(card).getByText("Cache write")).toHaveClass("sr-only");
    expect(within(card).queryByText("Credits")).not.toBeInTheDocument();
    expect(within(card).getByText("Succeeded")).toHaveClass("sr-only");
  });
});
