import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { formatTime, unixToDate } from "@/lib/format";
import { mockDb } from "@/lib/mocks/db";
import { jsonError } from "@/lib/mocks/http";
import { mockServer } from "@/lib/mocks/node";
import { maskEmail, maskEmailsInText } from "@/lib/privacy";
import { closestTo, present } from "@/test/dom";
import { renderApp } from "@/test/render";
import { inMemoryRequestsHandler } from "./mocks";
// Preload the lazy account sheet: a cold import took over 5s on CI and failed the test.
import "@/features/accounts/account-detail-sheet";
import { bodyRows, RECENT_REQUESTS, setUpRequestsPage, waitForRows } from "@/test/requests-page";

setUpRequestsPage();

describe("RequestsPage detail and states", () => {
  it("opens the detail sheet with the full message on row click", async () => {
    const { user } = await renderApp("/requests");
    await waitForRows();
    const failed = mockDb.requests
      .slice(0, 25)
      .filter((record) => !record.success && record.email && record.message)
      .sort((a, b) => (b.message?.length ?? 0) - (a.message?.length ?? 0))[0];
    if (!failed.message) throw new Error("no failed row with a message");
    const masked = maskEmailsInText(failed.message);

    const row = bodyRows().find((candidate) => within(candidate).queryByText(masked));
    if (!row) throw new Error("row not rendered");
    await user.click(row);

    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("heading", { level: 2, name: failed.model || "Request details" }),
    ).toBeInTheDocument();
    expect(within(dialog).getByTestId("request-message")).toHaveTextContent(masked);
    expect(within(dialog).getByText(String(failed.id))).toBeInTheDocument();
    expect(within(dialog).getByText(failed.accountId)).toBeInTheDocument();
  });

  it("leads a failed request's sheet with the error and drops the duplicate status code", async () => {
    const { user } = await renderApp("/requests?status=failed");
    await waitFor(() => {
      expect(bodyRows().length).toBeGreaterThan(0);
    });
    await user.click(within(bodyRows()[0]).getAllByRole("cell")[4]);
    const dialog = await screen.findByRole("dialog");
    const headings = within(dialog)
      .getAllByRole("heading", { level: 2 })
      .map((heading) => heading.textContent)
      .slice(1);
    expect(headings).toEqual(["Summary", "Request"]);
    expect(within(dialog).queryByText("Cache read")).not.toBeInTheDocument();
    const panel = dialog.querySelector('[data-slot="sheet-panel"]');
    expect(panel?.firstElementChild).toHaveAttribute("data-slot", "alert");
    expect(within(dialog).getByRole("button", { name: "Copy message" })).toBeInTheDocument();
    expect(within(dialog).queryByText("Status code")).not.toBeInTheDocument();
    const request = within(dialog).getByRole("region", { name: "Request" });
    expect(within(request).getByText(/^Request ID/).parentElement).toHaveTextContent(/#\d+$/);
    expect(within(dialog).queryByRole("button", { name: "Copy Request ID" })).toBeNull();
  });

  it("splits a request's tokens into input and output with the cache counts", async () => {
    const { user } = await renderApp("/requests?status=success");
    await waitFor(() => {
      expect(bodyRows().length).toBeGreaterThan(0);
    });
    await user.click(within(bodyRows()[0]).getAllByRole("cell")[4]);
    const dialog = await screen.findByRole("dialog");
    const summary = within(dialog).getByRole("region", { name: "Summary" });
    for (const label of ["Duration", "Credits", "Tokens", "Input", "Output", "Cache read"]) {
      expect(within(summary).getByText(label)).toBeInTheDocument();
    }
    const request = within(dialog).getByRole("region", { name: "Request" });
    expect(within(request).getByText("Status code")).toBeInTheDocument();
    expect(within(request).getByRole("button", { name: "Copy Account ID" })).toBeInTheDocument();
  });

  it("opens the account's own sheet over the request, and Escape closes only that", async () => {
    const { user } = await renderApp("/requests?status=success");
    await waitFor(() => {
      expect(bodyRows().length).toBeGreaterThan(0);
    });
    await user.click(within(bodyRows()[0]).getAllByRole("cell")[4]);
    const dialog = await screen.findByRole("dialog");
    await user.click(await within(dialog).findByRole("button", { name: "Open account" }));
    await waitFor(
      () => {
        expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(2);
      },
      { timeout: 10_000 },
    );
    expect(await screen.findByRole("button", { name: "Refresh usage" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Refresh usage" })).not.toBeInTheDocument();
    });
    expect(screen.getByRole("dialog")).toBe(dialog);
  }, 15_000);

  it("offers no account to open for an auth failure", async () => {
    const { user } = await renderApp("/requests");
    await waitForRows();
    const row = bodyRows().find((candidate) =>
      within(candidate).queryByText("Invalid or missing API key"),
    );
    if (!row) throw new Error("auth failure row missing");
    await user.click(within(row).getAllByRole("cell")[4]);
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("heading", { level: 2, name: "Request details" }),
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Open account" })).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Copy as JSON" })).toBeInTheDocument();
  });

  it("opens the sheet with Enter and steps to the next row", async () => {
    const { user } = await renderApp("/requests");
    await waitForRows();
    const first = mockDb.requests[0];
    const second = mockDb.requests[1];
    bodyRows()[0].focus();
    await user.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(String(first.id))).toBeInTheDocument();
    expect(within(dialog).getByText("1 of 25 on this page")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Previous request" })).toBeDisabled();
    await user.click(within(dialog).getByRole("button", { name: "Next request" }));
    expect(await within(dialog).findByText(String(second.id))).toBeInTheDocument();
    expect(within(dialog).getByText("2 of 25 on this page")).toBeInTheDocument();
  });

  it("focuses the sheet itself on open, so one Escape closes it", async () => {
    const { user } = await renderApp("/requests");
    await waitForRows();
    const row = bodyRows()[0];
    row.focus();
    await user.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => {
      expect(dialog).toHaveFocus();
    });
    expect(within(dialog).getByRole("button", { name: "Copy Account ID" })).not.toHaveFocus();
    expect(document.querySelector("[data-slot=tooltip-popup]")).toBeNull();

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(row).toHaveFocus();
  });

  it("focuses the sheet, not a copy button, when a row is clicked", async () => {
    const { user } = await renderApp("/requests");
    await waitForRows();
    await user.click(within(bodyRows()[0]).getAllByRole("cell")[4]);
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => {
      expect(dialog).toHaveFocus();
    });
  });

  it("opens the search hint on click, so a tap works on touch screens", async () => {
    const { user } = await renderApp("/requests");
    await waitForRows();
    expect(screen.queryByText(/Search also matches the full API key/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "About search" }));
    expect(await screen.findByText(/Search also matches the full API key/)).toBeVisible();
  });

  it("shows the age over the clock time in a machine-readable time element", async () => {
    await renderApp("/requests");
    await waitForRows();
    const record = mockDb.requests[0];
    const timeCell = within(bodyRows()[0]).getAllByRole("cell")[0];
    const age = timeCell.querySelector("time");
    expect(age?.textContent).toMatch(/^(now|\d+[smhd] ago)$/);
    expect(timeCell).toHaveTextContent(formatTime(record.ts, "en"));
    expect(age).toHaveAttribute("datetime", unixToDate(record.ts).toISOString());
    expect(timeCell.querySelector("[title]")).toBeNull();
  });

  it("masks emails when privacy mode is on", async () => {
    await renderApp("/requests", { privacy: true });
    await waitForRows();
    const emails = [
      ...new Set(
        mockDb.requests
          .slice(0, 25)
          .map((record) => record.email)
          .filter((email): email is string => Boolean(email?.includes("@"))),
      ),
    ];
    expect(emails.length).toBeGreaterThan(0);
    const table = screen.getByRole("table");
    for (const email of emails) {
      expect(table).not.toHaveTextContent(email);
      expect(within(table).getAllByText(maskEmail(email)).length).toBeGreaterThan(0);
    }
  });

  it("shows full emails when privacy mode is off", async () => {
    await renderApp("/requests", { privacy: false });
    await waitForRows();
    const email = mockDb.requests.slice(0, 25).find((record) => record.email)?.email;
    if (!email) throw new Error("no email in the first page");
    expect(within(screen.getByRole("table")).getAllByText(email).length).toBeGreaterThan(0);
  });

  it("shows the memory note for an in-memory response", async () => {
    mockServer.use(inMemoryRequestsHandler());
    await renderApp("/requests");
    await waitForRows();
    expect(
      screen.getByText("Showing the last 200 requests from memory. History is unavailable."),
    ).toBeInTheDocument();
    expect(screen.getByText("1–25 of 200")).toBeInTheDocument();
  });

  it("does not show the memory note for persisted history", async () => {
    await renderApp("/requests");
    await waitForRows();
    expect(screen.queryByText(/from memory/)).not.toBeInTheDocument();
  });

  it("shows No matches with a Clear filters action", async () => {
    const { user, router } = await renderApp("/requests?search=no-such-request&status=failed");
    expect(await screen.findByText("No matches")).toBeInTheDocument();
    expect(screen.queryByText("0–0 of 0")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Next" })).not.toBeInTheDocument();
    await user.click(
      present(screen.getAllByRole("button", { name: "Clear filters" }).at(-1), "Clear filters"),
    );
    await waitFor(() => {
      expect(router.state.location.search).toEqual({});
    });
    await waitForRows();
    expect(screen.getByRole("searchbox", { name: "Search requests" })).toHaveValue("");
    expect(screen.getByRole("tab", { selected: true })).toHaveFocus();
  });

  it("shows the empty state when there are no requests", async () => {
    mockDb.requests = [];
    await renderApp("/requests");
    expect(await screen.findByText("No requests yet")).toBeInTheDocument();
    expect(
      screen.getByText("Requests appear here once a client calls the proxy."),
    ).toBeInTheDocument();
    expect(screen.queryByText("0–0 of 0")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Previous" })).not.toBeInTheDocument();
    expect(screen.queryByRole("searchbox", { name: "Search requests" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
  });

  it("offers the first page when the page is out of range", async () => {
    const { user, router } = await renderApp("/requests?page=40");
    expect(await screen.findByText("No requests on this page")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Go to first page" }));
    await waitFor(() => {
      expect(router.state.location.search).toEqual({});
    });
    await waitForRows();
    expect(screen.getByRole("tab", { selected: true })).toHaveFocus();
  });

  it("shows an error state with retry when the first load fails", async () => {
    let fail = true;
    mockServer.use(
      http.get(RECENT_REQUESTS, () =>
        fail
          ? jsonError(500, "database is locked", {
              code: "internal_error",
              detail: "database is locked",
            })
          : undefined,
      ),
    );
    const { user } = await renderApp("/requests");
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load requests");
    fail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitForRows();
  });

  it("keeps the rows and says above them why a refresh failed, until one succeeds", async () => {
    let fail = false;
    mockServer.use(
      http.get(RECENT_REQUESTS, () =>
        fail ? HttpResponse.json({ error: "database is locked" }, { status: 500 }) : undefined,
      ),
    );
    const { user } = await renderApp("/requests");
    await waitForRows();
    fail = true;
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    const notice = closestTo(
      await screen.findByText("database is locked"),
      '[data-slot="action-error"]',
    );
    expect(notice).not.toBeNull();
    expect(bodyRows()).toHaveLength(25);

    fail = false;
    await user.click(within(notice).getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(screen.queryByText("database is locked")).toBeNull();
    });
    expect(screen.getByRole("tab", { selected: true })).toHaveFocus();
    expect(bodyRows()).toHaveLength(25);
  });

  it("shows a failed Try again as a new alert, so it is read out again", async () => {
    let failures = 0;
    mockServer.use(
      http.get(RECENT_REQUESTS, () => {
        if (failures === 0) return undefined;
        failures++;
        return HttpResponse.json({ error: "database is locked" }, { status: 500 });
      }),
    );
    const { user } = await renderApp("/requests");
    await waitForRows();
    failures = 1;
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    const first = closestTo(
      await screen.findByText("database is locked"),
      '[data-slot="action-error"]',
    );
    const before = failures;
    await user.click(within(first).getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(failures).toBeGreaterThan(before);
    });
    await waitFor(() => {
      expect(first).not.toBeInTheDocument();
    });
    expect(screen.getByRole("alert")).toHaveTextContent("database is locked");
  });

  it("closes the failed-refresh line until the next failure", async () => {
    let fail = false;
    mockServer.use(
      http.get(RECENT_REQUESTS, () =>
        fail ? HttpResponse.json({ error: "database is locked" }, { status: 500 }) : undefined,
      ),
    );
    const { user } = await renderApp("/requests");
    await waitForRows();
    fail = true;
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    const notice = closestTo(
      await screen.findByText("database is locked"),
      '[data-slot="action-error"]',
    );
    await user.click(within(notice).getByRole("button", { name: "Close" }));
    expect(screen.queryByText("database is locked")).toBeNull();
    expect(screen.getByRole("tab", { selected: true })).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText("database is locked")).toBeInTheDocument();
  });

  it("hands focus to Refresh when an empty log's failed-refresh line goes", async () => {
    mockDb.requests = [];
    let fail = false;
    mockServer.use(
      http.get(RECENT_REQUESTS, () =>
        fail ? HttpResponse.json({ error: "database is locked" }, { status: 500 }) : undefined,
      ),
    );
    const { user } = await renderApp("/requests");
    await screen.findByText("No requests yet");
    fail = true;
    const refresh = screen.getByRole("button", { name: "Refresh" });
    await user.click(refresh);
    const notice = closestTo(
      await screen.findByText("database is locked"),
      '[data-slot="action-error"]',
    );
    await user.click(within(notice).getByRole("button", { name: "Close" }));
    expect(screen.queryByText("database is locked")).toBeNull();
    expect(refresh).toHaveFocus();
  });
});
