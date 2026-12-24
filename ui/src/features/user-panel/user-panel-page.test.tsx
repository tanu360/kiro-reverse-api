import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { UserKey } from "@/lib/api/user-panel";
import { mockDb, mockNowUnix } from "@/lib/mocks/db";
import { renderApp } from "@/test/render";
import {
  adminCalls,
  renderPanel,
  requestsTable,
  setUpUserPanel,
  signIn,
  userKey,
} from "@/test/user-panel-page";
import { userKeyStatus } from "./key-status";

setUpUserPanel();

describe("userKeyStatus", () => {
  const now = 1_800_000_000;
  const status = (patch: Partial<UserKey>) => userKeyStatus(userKey(patch), now);
  const tokensOut = { enabled: false, tokenLimit: 100, tokensUsed: 100 };
  const creditsOut = { enabled: false, creditLimit: 5, creditsUsed: 5.2 };
  const callsOut = { callLimit: 10, successfulCalls: 10 };

  it("reads off before expired, and a passed expiry as expired", () => {
    expect(status({})).toBe("active");
    expect(status({ enabled: false, expired: true, expiresAt: now - 1 })).toBe("off");
    expect(status({ expired: true, expiresAt: now - 1 })).toBe("expired");
    expect(status({ expiresAt: now - 1 })).toBe("expired");
  });

  it("reads a reached limit in the proxy's order: off (a token or credit limit), expired, calls", () => {
    expect(status(tokensOut)).toBe("tokenLimit");
    expect(status(creditsOut)).toBe("creditLimit");
    expect(status(callsOut)).toBe("callLimit");
    expect(status({ ...tokensOut, ...creditsOut, ...callsOut })).toBe("tokenLimit");
    expect(status({ ...creditsOut, ...callsOut })).toBe("creditLimit");
    expect(status({ ...callsOut, enabled: false })).toBe("off");
    expect(status({ ...tokensOut, expired: true, expiresAt: now - 1 })).toBe("tokenLimit");
    expect(status({ ...creditsOut, expiresAt: now - 1 })).toBe("creditLimit");
    expect(status({ ...tokensOut, enabled: true, expiresAt: now - 1 })).toBe("expired");
    expect(status({ ...callsOut, expiresAt: now - 1 })).toBe("expired");
    expect(status({ tokenLimit: 100, tokensUsed: 99, callLimit: 10, successfulCalls: 9 })).toBe(
      "active",
    );
    expect(status({ tokensUsed: 5_000, creditsUsed: 50, successfulCalls: 500 })).toBe("active");
  });
});

describe("/user", () => {
  it("sends a visitor without a session to the key sign-in page", async () => {
    const { router } = await renderApp("/user", { authed: false });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/user/login");
    });
    expect(
      await screen.findByRole("heading", { level: 1, name: "Check your API key" }),
    ).toBeInTheDocument();
    expect(adminCalls).toEqual([]);
  });

  it("heads the page with the key's name, masked key and Active status, calling no admin API", async () => {
    const stored = await signIn();
    await renderPanel();
    expect(screen.getByText(stored.keyMasked)).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.queryByText(/The proxy refuses its requests/)).not.toBeInTheDocument();
    await requestsTable();
    await screen.findByRole("list", { name: "Models" });
    expect(adminCalls).toEqual([]);
  });

  it("shows when an active key expires", async () => {
    await signIn({ expiresAt: mockNowUnix() + 30 * 86_400 });
    await renderPanel();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText(/^Expires /)).toBeInTheDocument();
  });

  it("says a turned-off key gets its requests refused", async () => {
    await signIn({ enabled: false });
    await renderPanel();
    expect(screen.getByText("Turned off")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("says calls to the server's own address are not counted when keys are not required", async () => {
    mockDb.settings.requireApiKey = false;
    await signIn();
    await renderPanel();
    expect(screen.getByRole("note")).toHaveTextContent(
      "This server does not ask for API keys on its own address, so calls made there do not count here. Calls through its public link always do.",
    );
  });

  it("says an expired key gets its requests refused", async () => {
    await signIn({ expiresAt: mockNowUnix() - 3600 });
    await renderPanel();
    expect(screen.getAllByText("Expired").length).toBeGreaterThan(0);
    expect(screen.getByRole("alert")).toHaveTextContent(/^This key expired on .+\. The proxy/);
  });

  it("shows the usage cards with the key's limits, and its rate limit, models and dates", async () => {
    await signIn({ rpmLimit: 60, allowedModels: ["claude-sonnet-4.5", "claude-opus-4.8"] });
    await renderPanel();
    const usage = screen.getByRole("region", { name: "Usage" });
    expect(
      within(usage).getByRole("meter", { name: "Tokens used: 1,874,210 of 2,000,000" }),
    ).toBeInTheDocument();
    expect(within(usage).getByText("1.9M of 2M")).toBeInTheDocument();
    expect(within(usage).getByText("94% of key limit")).toHaveClass("text-warning-foreground");
    expect(within(usage).getByText("46.20 of 50.00")).toBeInTheDocument();
    await waitFor(() => {
      expect(usage.querySelector('[data-slot="usage-kpis"]')).not.toHaveAttribute("aria-busy");
    });
    expect(
      within(usage).getAllByText(/vs previous 24 hours|the 24 hours before/).length,
    ).toBeGreaterThanOrEqual(3);
    const details = screen.getByRole("region", { name: "Key details" });
    expect(within(details).getByText("60/min")).toBeInTheDocument();
    expect(
      within(within(details).getByRole("list", { name: "Allowed models" }))
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["claude-sonnet-4.5", "claude-opus-4.8"]);
    expect(within(details).getByText("Never")).toBeInTheDocument();
    const setup = screen.getByRole("region", { name: "Client setup" });
    const code = setup.querySelector("pre")?.textContent ?? "";
    expect(code).toContain('"model": "claude-sonnet-4.5"');
    expect(code).toContain('-H "x-api-key: $KIRO_API_KEY"');
  });

  it("shows the admin Endpoints and Client setup cards with the key's own Require API key", async () => {
    await signIn();
    const { user } = await renderPanel();
    const list = screen.getByRole("list", { name: "Endpoints" });
    const origin = window.location.origin;
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((item) => item.querySelector('[data-slot="endpoint-url"]')?.textContent),
    ).toEqual([
      `${origin}/v1/messages`,
      `${origin}/v1/messages/count_tokens`,
      `${origin}/v1/chat/completions`,
      `${origin}/v1/responses`,
      `${origin}/v1/models`,
      `${origin}/v1/codex/models`,
      `${origin}/v1/stats`,
      `${origin}/v1/requests/{id}`,
    ]);
    expect(screen.getByTestId("endpoints-auth-hint")).toHaveTextContent(
      /^Send your API key as Authorization: Bearer <key> or X-Api-Key: <key>\.$/,
    );
    const setup = screen.getByRole("region", { name: "Client setup" });
    expect(within(setup).queryByRole("note")).not.toBeInTheDocument();
    await user.click(within(setup).getByRole("tab", { name: "Codex" }));
    expect(within(setup).getByRole("tabpanel", { name: "Codex" })).toHaveTextContent(
      `base_url = "${origin}/v1"`,
    );
    await requestsTable();
    expect(adminCalls).toEqual([]);
  });

  it("keeps both cards to the holder's own key when keys are not required", async () => {
    mockDb.settings.requireApiKey = false;
    await signIn();
    await renderPanel();
    expect(screen.getByTestId("endpoints-auth-hint")).toHaveTextContent(/^Send your API key as /);
    const setup = screen.getByRole("region", { name: "Client setup" });
    expect(within(setup).queryByRole("note")).not.toBeInTheDocument();
    expect(setup).toHaveTextContent("Set KIRO_API_KEY to your API key first.");
    await requestsTable();
    expect(adminCalls).toEqual([]);
  });

  it("reads All models for a key without a model list", async () => {
    await signIn({ allowedModels: [] });
    await renderPanel();
    const details = screen.getByRole("region", { name: "Key details" });
    expect(within(details).getByText("All models")).toBeInTheDocument();
  });
});
