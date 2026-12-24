import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { describe, expect, it, vi } from "vitest";
import { USER_API_BASE } from "@/lib/api/user-panel";
import { getUserToken } from "@/lib/auth/user-session";
import { jsonError } from "@/lib/mocks/http";
import { mockServer } from "@/lib/mocks/node";
import {
  adminCalls,
  bodyRows,
  renderPanel,
  request,
  requestsTable,
  serveRequests,
  setUpUserPanel,
  signIn,
} from "@/test/user-panel-page";

setUpUserPanel();

describe("/user requests and session", () => {
  it("shows the Requests table's columns and tabs with counts, without accounts, keys or search", async () => {
    serveRequests();
    await signIn();
    await renderPanel();
    const table = await requestsTable();
    const headers = within(table)
      .getAllByRole("columnheader")
      .map((header) => header.textContent);
    expect(headers).toEqual([
      "Time",
      "Model",
      "Tokens",
      "Cache hit",
      "Credits",
      "Duration",
      "Speed",
      "Request ID",
      "Error",
    ]);
    const rows = bodyRows(table);
    expect(within(rows[0]).getByText("Claude Code")).toBeInTheDocument();
    expect(within(rows[1]).getByText("Anthropic API")).toBeInTheDocument();
    expect(rows[1].querySelector("[data-slot=output-speed]")).toHaveTextContent(/^150 tok\/s$/);
    expect(rows[1].querySelector("[data-slot=cache-hit]")).toHaveTextContent("0%");
    expect(rows[1].querySelector("[data-slot=request-id]")).toHaveTextContent("req_1");
    expect(within(rows[1]).getByRole("button", { name: "Copy request ID" })).toBeInTheDocument();
    expect(table.querySelector("[data-slot=http-status]")).toBeNull();
    const tabs = within(screen.getByRole("tablist", { name: "Status" }));
    expect(tabs.getByRole("tab", { name: /^All/ })).toHaveTextContent("All23");
    expect(tabs.getByRole("tab", { name: /^Succeeded/ })).toHaveTextContent("Succeeded19");
    expect(tabs.getByRole("tab", { name: /^Failed/ })).toHaveTextContent("Failed4");
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    for (const row of bodyRows(table)) expect(row).toHaveAttribute("tabindex", "0");
  });

  it("says once in the detail sheet that a request was refused", async () => {
    serveRequests({ errorType: "refusal" });
    await signIn();
    const { user } = await renderPanel();
    await user.click(within(bodyRows(await requestsTable())[0]).getByText("claude-model-0"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByText("Refused by the model")).toHaveLength(1);
  });

  it("opens the Requests detail sheet from a row, a key or a narrow row, with only the key's own facts", async () => {
    serveRequests();
    await signIn();
    const { user } = await renderPanel();
    const table = await requestsTable();
    const fact = (dialog: HTMLElement, label: string) =>
      [...dialog.querySelectorAll("dt")].find((term) => term.textContent === label)
        ?.nextElementSibling;

    await user.click(within(bodyRows(table)[4]).getByText("claude-failing"));
    let dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("heading", { level: 2, name: "claude-failing" }),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Failed 429")).toBeInTheDocument();
    expect(within(dialog).getByText("5 of 10 on this page")).toBeInTheDocument();
    expect(fact(dialog, "Error")).toHaveTextContent(/^Rate limited$/);
    expect(fact(dialog, "Status code")).toHaveTextContent(/^429$/);
    expect(fact(dialog, "Client")).toHaveTextContent(/^Claude Code$/);
    expect(fact(dialog, "Attempts")).toHaveTextContent(/^3$/);
    expect(fact(dialog, "Request ID")).toHaveTextContent(/^req_4/);
    expect(within(dialog).getByRole("button", { name: "Copy Request ID" })).toBeInTheDocument();
    expect(fact(dialog, "Duration")).toHaveTextContent("2.00s2,000 ms");
    for (const name of ["Open account", "Conversation", "Replay", "Copy as JSON"]) {
      expect(within(dialog).queryByRole("button", { name })).not.toBeInTheDocument();
    }
    for (const label of ["Account", "API key", "Account ID", "Trace ID", "Conversation ID"]) {
      expect(fact(dialog, label)).toBeUndefined();
    }
    expect(within(dialog).queryByRole("region", { name: "Attempts" })).not.toBeInTheDocument();
    expect(within(dialog).queryByTestId("request-message")).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Previous request" }));
    expect(
      await within(dialog).findByRole("heading", { level: 2, name: "claude-model-3" }),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("4 of 10 on this page")).toBeInTheDocument();
    expect(fact(dialog, "Status code")).toHaveTextContent(/^200$/);
    expect(fact(dialog, "Client")).toHaveTextContent(/^Anthropic API$/);
    expect(fact(dialog, "Credits")).toHaveTextContent(/^0\.05$/);
    expect(fact(dialog, "Output")).toHaveTextContent("300150 tok/s");
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    bodyRows(table)[0].focus();
    await user.keyboard("{Enter}");
    dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("heading", { level: 2, name: "claude-model-0" }),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Previous request" })).toBeDisabled();
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    const open = screen.getAllByRole("button", { name: /^Request details, / });
    expect(open).toHaveLength(10);
    await user.click(open[1]);
    dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("heading", { level: 2, name: "claude-model-1" }),
    ).toBeInTheDocument();
    expect(adminCalls).toEqual([]);
  });

  it("filters the requests by status and pages through them", async () => {
    const seen = serveRequests();
    await signIn();
    const { user } = await renderPanel();
    const table = await requestsTable();
    expect(bodyRows(table)).toHaveLength(10);
    expect(within(table).getAllByText("1h 15m")).toHaveLength(2);
    expect(screen.getByText("1–10 of 23")).toBeInTheDocument();
    expect(seen.at(-1)?.get("status")).toBe("all");

    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(screen.getByText("11–20 of 23")).toBeInTheDocument();
    });
    expect(seen.at(-1)?.get("page")).toBe("2");

    await user.click(screen.getByRole("tab", { name: /^Failed/ }));
    await waitFor(() => {
      expect(bodyRows(table)).toHaveLength(4);
    });
    expect(seen.at(-1)?.get("status")).toBe("error");
    expect(seen.at(-1)?.get("page")).toBe("1");
    for (const row of bodyRows(table)) {
      expect(within(row).getByText("Failed 429")).toHaveClass("sr-only");
      expect(within(row).getByText("Rate limited")).toBeInTheDocument();
      expect(within(row).getByText("Rate limited · 429")).toBeInTheDocument();
      expect(row.querySelector("[data-slot=error-message]")).toBeNull();
    }
    expect(screen.queryByRole("button", { name: "Next" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /^Succeeded/ }));
    await waitFor(() => {
      expect(seen.at(-1)?.get("status")).toBe("success");
    });
    await waitFor(() => {
      expect(screen.getByText("1–10 of 19")).toBeInTheDocument();
    });
  });

  it("sorts on the server from a header or Sort by, offering no account sorts", async () => {
    const seen = serveRequests();
    await signIn();
    const { user } = await renderPanel();
    const table = await requestsTable();
    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(seen.at(-1)?.get("page")).toBe("2");
    });

    await user.click(within(table).getByRole("button", { name: "Model" }));
    await waitFor(() => {
      expect(seen.at(-1)?.get("sort")).toBe("model");
    });
    expect(seen.at(-1)?.get("order")).toBe("asc");
    expect(seen.at(-1)?.get("page")).toBe("1");
    await waitFor(() => {
      expect(bodyRows(table)[0]).toHaveTextContent("claude-failing");
    });
    await user.click(within(table).getByRole("button", { name: "Model" }));
    await waitFor(() => {
      expect(seen.at(-1)?.get("order")).toBe("desc");
    });

    await user.click(screen.getByRole("button", { name: "Sort by: Model" }));
    const options = (await screen.findAllByRole("menuitemradio")).map((item) => item.textContent);
    expect(options).toEqual([
      "Time",
      "Status",
      "Model",
      "Tokens",
      "Credits",
      "Duration",
      "Ascending",
      "Descending",
    ]);
    await user.click(screen.getByRole("menuitemradio", { name: "Tokens" }));
    await waitFor(() => {
      expect(seen.at(-1)?.get("sort")).toBe("tokens");
    });
    expect(seen.at(-1)?.get("order")).toBe("asc");
    expect(screen.getByRole("button", { name: "Sort by: Tokens" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Rows: 10" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "25" }));
    await waitFor(() => {
      expect(seen.at(-1)?.get("pageSize")).toBe("25");
    });
    await waitFor(() => {
      expect(bodyRows(table)).toHaveLength(23);
    });
  });

  it("says when a filter has no requests and offers all of them", async () => {
    mockServer.use(
      http.get(`${USER_API_BASE}/requests`, ({ request: req }) => {
        const params = new URL(req.url).searchParams;
        const rows = params.get("status") === "error" ? [] : [request(0)];
        return HttpResponse.json({ requests: rows, total: rows.length, page: 1, pageSize: 10 });
      }),
    );
    await signIn();
    const { user } = await renderPanel();
    await requestsTable();
    await user.click(screen.getByRole("tab", { name: /^Failed/ }));
    expect(await screen.findByText("No matches")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /^All/ })).toHaveAttribute("aria-selected", "true");
    });
    expect(screen.getByRole("tab", { name: /^All/ })).toHaveFocus();
  });

  it("signs out: revokes the session and goes to the key sign-in page", async () => {
    let deleted = 0;
    mockServer.use(
      http.delete(`${USER_API_BASE}/session`, () => {
        deleted += 1;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await signIn();
    const { router, user } = await renderPanel();
    const navigate = vi.spyOn(router, "navigate");
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/user/login");
    });
    const toLogin = navigate.mock.calls.filter(([options]) => options.to === "/user/login");
    expect(toLogin).toHaveLength(1);
    expect(toLogin[0]?.[0]).toMatchObject({ replace: true });
    expect(deleted).toBe(1);
    expect(getUserToken()).toBeNull();
    expect(adminCalls).toEqual([]);
  });

  it("goes to the key sign-in page, which says the session expired, when it expires", async () => {
    await signIn();
    const { router, queryClient } = await renderPanel();
    mockServer.use(
      http.get(`${USER_API_BASE}/*`, () =>
        jsonError(401, "Unauthorized", { code: "user_session_expired" }),
      ),
    );
    await queryClient.refetchQueries();
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/user/login");
    });
    const notice = await screen.findByText("Your session expired. Sign in again.");
    expect(notice.closest("[role=alert]")).not.toBeNull();
    expect(getUserToken()).toBeNull();
  });
});
