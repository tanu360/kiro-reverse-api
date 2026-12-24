import { act, screen, waitFor, within } from "@testing-library/react";
import { delay, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { findIn } from "@/test/dom";
import {
  type Body,
  breakdownBody,
  keyBody,
  NOW,
  region,
  renderPanel,
  requestsBody,
  row,
  serve,
  setUpUserPanelEdge,
  tableRows,
  totals,
  usageBody,
} from "@/test/user-panel-edge";

setUpUserPanelEdge();

describe("data at the edges", () => {
  it("wraps a 120-character name, emoji and right-to-left text included", async () => {
    const name = `🔑 مفتاح الإنتاج ${"production-key-".repeat(10)}`.slice(0, 120);
    serve({ key: keyBody({ name }) });
    await renderPanel(name);
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading).toHaveTextContent(name);
    expect(heading).toHaveClass("wrap-anywhere");
  });

  it("titles a key without a name API key", async () => {
    serve({ key: keyBody({ name: "   " }) });
    await renderPanel("API key");
  });

  it("shows counters in the billions in full on the meters and compact on the cards", async () => {
    serve({
      key: keyBody({ tokensUsed: 4_999_999_999, tokenLimit: 10_000_000_000 }),
      usage: usageBody(
        totals({ requests: 1_234_567_890, succeeded: 1_234_567_890, tokens: 2_500_000_000 }),
      ),
    });
    await renderPanel();
    const usage = region("Usage");
    expect(
      within(usage).getByRole("meter", { name: "Tokens used: 4,999,999,999 of 10,000,000,000" }),
    ).toBeInTheDocument();
    expect(within(usage).getByText("5B of 10B")).toBeInTheDocument();
    expect(within(usage).getByText("50% of key limit")).toBeInTheDocument();
    expect(await within(usage).findByText("1,234,567,890")).toBeInTheDocument();
    expect(within(usage).getByText("2.5B")).toBeInTheDocument();
  });

  it("reads a limit of 0 as unlimited, and one used up or overrun as reached", async () => {
    serve({
      key: keyBody({
        tokenLimit: 0,
        tokensUsed: 12,
        creditLimit: 50,
        creditsUsed: 50,
        callLimit: 10,
        successfulCalls: 15,
      }),
    });
    await renderPanel();
    const usage = region("Usage");
    expect(within(usage).getByText("12 since created")).toBeInTheDocument();
    expect(within(usage).getByText("No key limit")).toBeInTheDocument();
    expect(within(usage).getByText("50.00 of 50.00")).toBeInTheDocument();
    expect(within(usage).getByText("Limit reached · 100%")).toBeInTheDocument();
    expect(within(usage).getByText("15 of 10")).toBeInTheDocument();
    expect(within(usage).getByText("Limit reached · 150%")).toBeInTheDocument();
    const meters = within(usage).getAllByRole("meter");
    expect(meters).toHaveLength(2);
    expect(meters[0]).toHaveAttribute("aria-valuenow", "10");
  });

  it.each([
    [1, "1/min"],
    [10_000, "10,000/min"],
  ])("shows a rate limit of %i as %s", async (rpmLimit, text) => {
    serve({ key: keyBody({ rpmLimit }) });
    await renderPanel();
    expect(within(region("Key details")).getByText(text)).toBeInTheDocument();
  });

  it("lists one or forty allowed models, an 80-character ID included", async () => {
    const long = `claude-${"x".repeat(73)}`;
    const models = [long, ...Array.from({ length: 39 }, (_, index) => `model-${String(index)}`)];
    serve({ key: keyBody({ allowedModels: models }) });
    await renderPanel();
    const list = within(region("Key details")).getByRole("list", { name: "Allowed models" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(models);
    const code = region("Client setup").querySelector("pre")?.textContent ?? "";
    expect(code).toContain(`"model": "${long}"`);
  });

  it("shows a credit too small to round as <0.01 and a large one with two decimals", async () => {
    serve({
      key: keyBody({ creditsUsed: 0.000_000_1 }),
      usage: usageBody(totals({ requests: 3, succeeded: 3, credits: 123_456.789 })),
    });
    await renderPanel();
    expect(within(region("Usage")).getByText("<0.01 since created")).toBeInTheDocument();
    expect(await within(region("Usage")).findByText("123,456.79")).toBeInTheDocument();
  });

  it("formats each request duration, error type, endpoint and a missing model", async () => {
    const errorTypes = [
      ["client_closed", "Client disconnected"],
      ["api_key_limit", "API key limit"],
      ["overage", "Overage"],
      ["quota", "Out of credits"],
      ["suspended", "Suspended"],
      ["profile", "Kiro profile"],
      ["proxy", "Proxy error"],
      ["auth", "Authentication"],
      ["stream", "Stream interrupted"],
      ["no_accounts", "No account available"],
      ["invalid_request", "Invalid request"],
      ["rate_limit", "Rate limited"],
      ["timeout", "Timeout"],
      ["upstream", "Upstream error"],
      ["unknown", "Unknown"],
      ["brand_new_type", "Unknown"],
    ] as const;
    const rows = [
      row({ durationMs: 0, requestId: "req_d0" }),
      row({ durationMs: 999, endpoint: "openai", requestId: "req_d1" }),
      row({ durationMs: 59_900, endpoint: "responses", requestId: "req_d2" }),
      row({ durationMs: 7_200_000, endpoint: "grpc", requestId: "req_d3" }),
      row({ model: "", endpoint: "", durationMs: 0, requestId: "req_d4" }),
      ...errorTypes.map(([errorType], index) =>
        row({
          success: false,
          status: 400 + index,
          errorType,
          credits: 0,
          inTokens: 0,
          outTokens: 0,
          totalTokens: 0,
          requestId: `req_e${String(index)}`,
        }),
      ),
    ];
    serve({ requests: () => HttpResponse.json({ ...requestsBody(rows), pageSize: 25 }) });
    await renderPanel();
    const body = await tableRows();
    const cells = (index: number) => within(body[index]);
    expect(cells(0).getAllByText("0ms")).toHaveLength(2);
    expect(cells(1).getAllByText("999ms")).toHaveLength(2);
    expect(cells(1).getByText("OpenAI API")).toBeInTheDocument();
    expect(cells(2).getAllByText("59.9s")).toHaveLength(2);
    expect(cells(2).getByText("OpenAI Responses")).toBeInTheDocument();
    expect(cells(3).getAllByText("2h")).toHaveLength(2);
    expect(cells(3).queryByText("grpc")).not.toBeInTheDocument();
    expect(cells(4).getAllByText("—").length).toBeGreaterThanOrEqual(2);
    errorTypes.forEach(([, label], index) => {
      expect(cells(5 + index).getByText(`Failed ${String(400 + index)}`)).toHaveClass("sr-only");
      expect(cells(5 + index).getByText(label)).toBeInTheDocument();
      expect(cells(5 + index).getByText(`${label} · ${String(400 + index)}`)).toBeInTheDocument();
      expect(body[5 + index].querySelector("[data-slot=http-status]")).toBeNull();
    });
  });

  it("cuts a long model ID in the table and the cards, as the Requests page does", async () => {
    const long = `claude-${"y".repeat(73)}`;
    serve({ requests: requestsBody([row({ model: long })]) });
    await renderPanel();
    await tableRows();
    const shown = screen.getAllByText(long);
    expect(shown).toHaveLength(2);
    for (const model of shown) expect(model).toHaveClass("truncate");
  });

  it("shows a dash for a request without a time and for a key without a creation date", async () => {
    serve({ key: keyBody({ createdAt: 0 }), requests: requestsBody([row({ ts: 0 })]) });
    await renderPanel();
    const details = region("Key details");
    expect(within(details).queryByText(/1970/)).not.toBeInTheDocument();
    const [first] = await tableRows();
    expect(first).not.toHaveTextContent(/1970|Jan 1/);
  });

  it("reads a last use the browser's clock puts ahead as just now", async () => {
    serve({ key: keyBody({ lastUsedAt: NOW + 120 }) });
    await renderPanel();
    const lastUsed = within(region("Key details")).getByText("Last used").nextElementSibling;
    expect(lastUsed).toHaveTextContent(/^(now|\d+ seconds? ago)$/);
  });

  it("says Never used for a key with no last use", async () => {
    serve({ key: keyBody({ lastUsedAt: 0 }) });
    await renderPanel();
    expect(within(region("Key details")).getByText("Never used")).toBeInTheDocument();
  });
});

describe("empty and partial data", () => {
  it("shows zeros and the empty chart for a range without this key's traffic", async () => {
    serve({ usage: usageBody(null) });
    await renderPanel();
    const usage = region("Usage");
    await waitFor(() => {
      expect(within(usage).getAllByText("0").length).toBeGreaterThan(0);
    });
    expect(within(usage).getByText("0.00")).toBeInTheDocument();
    expect(await screen.findAllByText("No usage in this range")).not.toHaveLength(0);
  });

  it("compares a quiet range with the busy stretch before it, with no failure rate", async () => {
    serve({ usage: { ...usageBody(totals()), previous: totals({ requests: 4, succeeded: 4 }) } });
    await renderPanel();
    const usage = region("Usage");
    await waitFor(() => {
      expect(within(usage).getByText(/vs previous 24 hours/).parentElement).toHaveTextContent(
        "−100% vs previous 24 hours",
      );
    });
    expect(within(usage).getByText("Nothing failed")).toBeInTheDocument();
    expect(within(usage).queryByText(/\d failed$/)).not.toBeInTheDocument();
  });

  it("says a breakdown without models has no usage", async () => {
    serve({ breakdown: breakdownBody([]) });
    await renderPanel();
    const models = await screen.findByRole("region", { name: "Usage by model" });
    expect(await within(models).findByText("No usage in this range")).toBeInTheDocument();
  });

  it("shows the models as the Overview's model mix: five by requests, the rest counted", async () => {
    const item = (id: string, requests: number, credits: number): Body => ({
      id,
      requests,
      succeeded: requests,
      failed: 0,
      tokens: requests * 100,
      credits,
    });
    serve({
      breakdown: breakdownBody([
        item("m-a", 2, 9),
        item("m-b", 9, 1),
        item("m-c", 7, 1),
        item("m-d", 5, 1),
        item("m-e", 4, 1),
        item("m-f", 3, 1),
        item("", 1, 0),
      ]),
    });
    await renderPanel();
    const card = await screen.findByRole("region", { name: "Usage by model" });
    const table = await within(card).findByRole("table", { name: "Models" });
    const names = within(table)
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell")[0]?.textContent);
    expect(names).toEqual(["m-b", "m-c", "m-d", "m-e", "m-f"]);
    expect(within(card).getByRole("figure", { name: "Share of requests by model" })).toBeVisible();
    expect(within(card).getByText("2 more models")).toBeInTheDocument();
  });

  it("switches the card to who called, by the Requests table's names", async () => {
    const item = (id: string, requests: number): Body => ({
      id,
      requests,
      succeeded: requests,
      failed: 0,
      tokens: requests * 100,
      credits: requests / 10,
    });
    serve({
      breakdown: {
        ...breakdownBody([item("m-a", 6)]),
        clients: [item("codex", 3), item("openai", 2), item("not-a-client", 1)],
      },
    });
    const { user } = await renderPanel();
    const card = await screen.findByRole("region", { name: "Usage by model" });
    await user.click(await within(card).findByRole("radio", { name: "By client" }));
    expect(card).toHaveAccessibleName("Usage by client");
    const table = within(card).getByRole("table", { name: "Usage by client" });
    const names = within(table)
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell")[0]?.textContent);
    expect(names).toEqual(["Codex", "OpenAI API", "Other"]);
  });

  it("offers the first page when a page past the end comes back empty", async () => {
    const all = Array.from({ length: 23 }, (_, index) =>
      row({ requestId: `req_${String(index)}` }),
    );
    serve({
      requests: (request) => {
        const url = new URL(request.url);
        const page = Number(url.searchParams.get("page"));
        const rows = page === 1 ? all.slice(0, 10) : [];
        return HttpResponse.json({ requests: rows, total: 23, page, pageSize: 10 });
      },
    });
    const { user } = await renderPanel();
    await tableRows();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("No requests on this page")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Go to first page" }));
    await waitFor(() => {
      expect(screen.getByText("1–10 of 23")).toBeInTheDocument();
    });
    const statusTabs = screen.getByRole("tablist", { name: "Status" });
    expect(within(statusTabs).getByRole("tab", { selected: true })).toHaveFocus();
  });

  it("pages only as deep as the server reads, and says so", async () => {
    const rows = Array.from({ length: 10 }, (_, index) =>
      row({ requestId: `req_${String(index)}` }),
    );
    serve({ requests: requestsBody(rows, 25_000) });
    await renderPanel();
    await tableRows();
    expect(screen.getByRole("button", { name: "Page 1,000" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Page 2,500" })).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "Only the first 10,000 requests can be paged. Sort or filter to see others.",
      ),
    ).toBeInTheDocument();
  });

  it("says nothing of the paging depth while every request fits in it", async () => {
    const rows = Array.from({ length: 10 }, (_, index) =>
      row({ requestId: `req_${String(index)}` }),
    );
    serve({ requests: requestsBody(rows, 10_000) });
    await renderPanel();
    await tableRows();
    expect(screen.getByRole("button", { name: "Page 1,000" })).toBeInTheDocument();
    expect(screen.queryByText(/can be paged/)).not.toBeInTheDocument();
  });

  it("turns the badge and notice to expired when the expiry passes on an open page", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const expiresAt = Math.floor(Date.now() / 1000) + 10;
    serve({ key: keyBody({ expiresAt }) });
    await renderPanel();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(11_000));
    await waitFor(() => {
      expect(screen.getByText("Expired")).toBeInTheDocument();
    });
    expect(screen.queryByText("Active")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/^This key expired on /);
  });

  it.each([
    [
      "token",
      { enabled: false, tokenLimit: 1_000, tokensUsed: 1_040 },
      "This key reached its token limit, so the proxy turned it off. Its requests are refused until the admin raises the limit or resets usage, then turns the key on again.",
    ],
    [
      "credit",
      { enabled: false, creditLimit: 5, creditsUsed: 5 },
      "This key reached its credit limit, so the proxy turned it off. Its requests are refused until the admin raises the limit or resets usage, then turns the key on again.",
    ],
    [
      "call",
      { callLimit: 10, successfulCalls: 10 },
      "This key reached its call limit. The proxy refuses its requests with a 429 error until the admin raises the limit or resets usage.",
    ],
  ])(
    "says a key at its %s limit gets its requests refused, not that it is off or active",
    async (_, patch, notice) => {
      serve({ key: keyBody(patch) });
      await renderPanel();
      expect(document.querySelector("[data-slot=key-status]")).toHaveTextContent(/^Limit reached$/);
      expect(screen.getByRole("alert")).toHaveTextContent(notice);
    },
  );

  it("says a key turned off at its call limit is turned off: the limit alone leaves it on", async () => {
    serve({ key: keyBody({ enabled: false, callLimit: 10, successfulCalls: 10 }) });
    await renderPanel();
    expect(document.querySelector("[data-slot=key-status]")).toHaveTextContent(/^Turned off$/);
    expect(screen.getByRole("alert")).toHaveTextContent(/^This key is turned off\./);
  });

  it("stops Refresh spinning once every panel query settles, the slow usage included", async () => {
    serve({
      usage: async () => {
        await delay(150);
        return HttpResponse.json(usageBody());
      },
    });
    const { user } = await renderPanel();
    const refresh = screen.getByRole("button", { name: "Refresh" });
    const kpis = findIn(document, "[data-slot=usage-kpis]");
    expect(kpis).toHaveAttribute("aria-busy", "true");
    expect(refresh).not.toHaveAttribute("aria-busy");
    await waitFor(() => {
      expect(kpis).not.toHaveAttribute("aria-busy");
    });
    expect(refresh).not.toHaveAttribute("aria-disabled");
    await user.click(refresh);
    await waitFor(() => {
      expect(refresh).toHaveAttribute("aria-busy", "true");
    });
    await waitFor(() => {
      expect(refresh).not.toHaveAttribute("aria-busy");
    });
    expect(refresh).not.toHaveAttribute("aria-disabled");
  });
});
