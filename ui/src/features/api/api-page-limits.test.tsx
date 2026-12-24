import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { type JSX, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { mockDb } from "@/lib/mocks/db";
import { apiUrl } from "@/lib/mocks/http";
import { mockServer } from "@/lib/mocks/node";
import { noop } from "@/lib/utils";
import {
  actionError,
  expectAnnounced,
  gate,
  keysTable,
  noActionError,
  renderPage,
  requests,
  row,
  scopeRadio,
  sent,
  settingsPosts,
  setUpApiPage,
  toAccessStep,
} from "@/test/api-page";
import { renderWithProviders } from "@/test/render";
import { AccountPicks } from "./account-picker";
import { ApiAccessCard } from "./api-access-card";
import { MAX_KEY_MODELS, MAX_KEY_TAGS } from "./api-key-form";
import { ApiPage } from "./api-page";
import { ClientSnippetsCard } from "./client-snippets";
import { EndpointsCard } from "./endpoints-card";
import { ModelPicks } from "./model-picker";

vi.mock("@/lib/clipboard", () => ({ copyText: vi.fn() }));

setUpApiPage();

describe("ApiPage limits and access", () => {
  it("edits a key in a sheet that keeps its models, including one no longer offered", async () => {
    const teamA = mockDb.apiKeys[0];
    teamA.allowedModels = ["claude-haiku-4.5", "retired-model"];
    const { user } = await renderPage();
    await user.click(within(keysTable()).getByRole("button", { name: "Actions for team-a" }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).queryByRole("tab")).not.toBeInTheDocument();
    for (const heading of ["General", "Limits", "Access"]) {
      expect(within(sheet).getByRole("heading", { name: heading })).toBeInTheDocument();
    }
    expect(scopeRadio(sheet, "Allowed models", "Only selected")).toBeChecked();
    const retired = await within(sheet).findByRole("checkbox", { name: "retired-model" });
    expect(retired).toBeChecked();
    await user.click(retired);
    await user.click(within(sheet).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(sent("PUT", `/api-keys/${teamA.id}`)).toHaveLength(1);
    });
    expect(sent("PUT", `/api-keys/${teamA.id}`)[0]?.body).toMatchObject({
      allowedModels: ["claude-haiku-4.5"],
    });
  });

  it("leaves a sheet open when a save from a sheet closed before it answered lands", async () => {
    const teamA = mockDb.apiKeys[0];
    const put = gate();
    mockServer.use(
      http.put(apiUrl("/api-keys/:id"), async () => {
        await put.wait();
      }),
    );
    const { user } = await renderPage();
    await user.click(within(keysTable()).getByRole("button", { name: "Actions for team-a" }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
    const first = await screen.findByRole("dialog");
    await user.click(within(first).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(sent("PUT", `/api-keys/${teamA.id}`)).toHaveLength(1);
    });
    await user.click(within(first).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    await user.click(within(keysTable()).getByRole("button", { name: "Actions for ci-runner" }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
    const second = await screen.findByRole("dialog");
    const listReads = sent("GET", "/api-keys").length;
    put.release();
    await waitFor(() => {
      expect(sent("GET", "/api-keys").length).toBeGreaterThan(listReads);
    });
    await new Promise((resolve) => setTimeout(resolve, 900));
    expect(screen.getByRole("dialog")).toBe(second);
    expect(within(second).getByRole("button", { name: "Save" })).toBeInTheDocument();
  });

  it("shows tags, accounts and models only under Only selected", async () => {
    const first = mockDb.accounts[0];
    first.tags = ["team-eu"];
    const { user } = await renderPage();
    await user.click(within(keysTable()).getByRole("button", { name: "Actions for team-a" }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
    const sheet = await screen.findByRole("dialog");
    expect(scopeRadio(sheet, "Accounts", "All accounts")).toBeChecked();
    expect(within(sheet).queryByRole("searchbox", { name: "Search accounts" })).toBeNull();
    expect(within(sheet).queryByRole("checkbox", { name: /team-eu/ })).toBeNull();
    expect(within(sheet).queryByRole("searchbox", { name: "Search models" })).toBeNull();
    await user.click(scopeRadio(sheet, "Accounts", "Only selected"));
    expect(await within(sheet).findByRole("checkbox", { name: /team-eu/ })).toBeInTheDocument();
    await user.click(scopeRadio(sheet, "Allowed models", "Only selected"));
    expect(await within(sheet).findByRole("checkbox", { name: "auto" })).toBeInTheDocument();
  });

  it("keeps a key's accounts while the account list fails to load", async () => {
    const teamA = mockDb.apiKeys[0];
    const [first, second] = mockDb.accounts;
    teamA.accountIds = [first.id, second.id];
    mockServer.use(
      http.get(apiUrl("/accounts"), () => HttpResponse.json({ error: "boom" }, { status: 500 })),
    );
    const { user } = await renderPage();
    await user.click(within(keysTable()).getByRole("button", { name: "Actions for team-a" }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog");

    expect(await within(dialog).findByText("Could not load accounts")).toBeInTheDocument();
    expect(within(dialog).queryByText("Deleted account")).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/ of \d+ selected$/)).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(sent("PUT", `/api-keys/${teamA.id}`)).toHaveLength(1);
    });
    expect(sent("PUT", `/api-keys/${teamA.id}`)[0]?.body).toMatchObject({
      accountIds: [first.id, second.id],
    });
  });

  it("shows successful calls against the call limit", async () => {
    const teamA = mockDb.apiKeys[0];
    const localDev = mockDb.apiKeys[3];
    teamA.callLimit = 20;
    teamA.successfulCalls = 20;
    localDev.callLimit = 5;
    localDev.successfulCalls = 2;
    const { user } = await renderPage();

    const teamRow = row("team-a");
    const calls = (key: HTMLElement) => key.querySelector('[data-measure="calls"]');
    expect(calls(teamRow)).toHaveTextContent(/^20 \/ 20 100%$/);
    expect(calls(row("local-dev"))).toHaveTextContent(/^2 \/ 5 40%$/);

    const badge = within(teamRow).getByRole("button", { name: "Limit reached" });
    await user.click(badge);
    expect(
      await screen.findByText(
        "The key reached its call limit, so clients get a 429 error. Raise the call limit or reset usage.",
      ),
    ).toBeInTheDocument();
    expect(within(teamRow).queryByText("Disabled")).not.toBeInTheDocument();
  });

  it("names what blocks a key in the proxy's order: disabled, expired, then a limit", async () => {
    const teamA = mockDb.apiKeys[0];
    const localDev = mockDb.apiKeys[3];
    teamA.enabled = false;
    teamA.callLimit = 20;
    teamA.successfulCalls = 20;
    localDev.expiresAt = Math.floor(Date.now() / 1000) - 60;
    localDev.callLimit = 5;
    localDev.successfulCalls = 5;
    await renderPage();

    const teamRow = row("team-a");
    expect(within(teamRow).getByText("Disabled")).toBeInTheDocument();
    expect(within(teamRow).queryByText("Limit reached")).not.toBeInTheDocument();
    const localRow = row("local-dev");
    expect(within(localRow).getByText("Expired")).toBeInTheDocument();
    expect(within(localRow).queryByText("Limit reached")).not.toBeInTheDocument();
    expect(within(row("ci-runner")).getByText("Limit reached")).toBeInTheDocument();
  });

  it("deletes a key only after the confirm", async () => {
    const { user } = await renderPage();
    const teamA = mockDb.apiKeys[0];
    await user.click(within(keysTable()).getByRole("button", { name: "Actions for team-a" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText("Delete team-a?")).toBeInTheDocument();
    expect(
      within(confirm).getByText(
        "Clients that use it can no longer call the proxy. This cannot be undone.",
      ),
    ).toBeInTheDocument();
    expect(sent("DELETE", `/api-keys/${teamA.id}`)).toHaveLength(0);
    await user.click(within(confirm).getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(sent("DELETE", `/api-keys/${teamA.id}`)).toHaveLength(1);
    });
    await waitFor(() => {
      expect(screen.queryByText("team-a")).not.toBeInTheDocument();
    });
  });

  it("turns Disable and Delete off for the last enabled key while keys are required", async () => {
    mockDb.settings.requireApiKey = true;
    for (const apiKey of mockDb.apiKeys) apiKey.enabled = apiKey.name === "team-a";
    const { user } = await renderPage();
    await screen.findByText("Clients must send an API key");
    await user.click(within(keysTable()).getByRole("button", { name: "Actions for team-a" }));
    const reason = "The last enabled key, while API keys are required";
    const disable = await screen.findByRole("menuitem", { name: new RegExp(`^Disable ${reason}`) });
    const remove = screen.getByRole("menuitem", { name: new RegExp(`^Delete ${reason}`) });
    expect(disable).toHaveAttribute("aria-disabled", "true");
    expect(remove).toHaveAttribute("aria-disabled", "true");
  });

  it("turns Require an API key off while no key is enabled, and says why", async () => {
    for (const apiKey of mockDb.apiKeys) apiKey.enabled = false;
    await renderPage();
    const toggle = screen.getByRole("switch", { name: "Require an API key" });
    await waitFor(() => {
      expect(toggle).toHaveAttribute("data-disabled");
    });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(screen.getByTestId("api-access-state")).toHaveTextContent(
      /^Create and enable at least one API key before you require one\.$/,
    );
    expect(settingsPosts).toHaveLength(0);
  });

  it("says calls through the public link still need a key while keys are not required", async () => {
    mockDb.tunnel.pinned = { enabled: true, state: "running", url: "https://kiro.tail1234.ts.net" };
    await renderPage();
    await waitFor(() => {
      expect(screen.getByTestId("api-access-state")).toHaveTextContent(
        /^Clients can call without a key, except through the public link$/,
      );
    });
  });

  it("says keys apply only through the public link while they are not required", async () => {
    await renderPage();
    const card = screen.getByRole("region", { name: "API keys" });
    const note =
      /While Require an API key is off, keys apply only to calls through the public link\./;
    expect(await within(card).findByText(note)).toBeInTheDocument();
  });

  it("leaves out the public link note while keys are required", async () => {
    mockDb.settings.requireApiKey = true;
    await renderPage();
    await screen.findByText("Clients must send an API key");
    expect(screen.queryByText(/keys apply only to calls through the public link/)).toBeNull();
  });

  it("turns Reset usage off for a key with no usage, and says why", async () => {
    const { user } = await renderPage();
    await user.click(within(keysTable()).getByRole("button", { name: "Actions for local-dev" }));
    const reset = await screen.findByRole("menuitem", { name: /^Reset usage No usage to reset$/ });
    expect(reset).toHaveAttribute("aria-disabled", "true");
  });

  it("notes that a key with one account has no routing to pick, keeping the select", async () => {
    const [first, second] = mockDb.accounts;
    const { user } = renderWithProviders(<ApiPage />, { privacy: false });
    await screen.findAllByText("team-a");
    await user.click(screen.getByRole("button", { name: "Create API key" }));
    const dialog = await screen.findByRole("dialog");
    await toAccessStep(user, dialog);
    const note = /Not used while the key can use only one account\./;
    await user.click(scopeRadio(dialog, "Accounts", "Only selected"));
    await user.click(
      await within(dialog).findByRole("checkbox", { name: (name) => name.includes(first.email) }),
    );
    expect(within(dialog).getByText(note)).toBeInTheDocument();
    expect(within(dialog).getByRole("combobox", { name: "Routing mode" })).not.toHaveAttribute(
      "data-disabled",
    );
    await user.click(
      within(dialog).getByRole("checkbox", { name: (name) => name.includes(second.email) }),
    );
    expect(within(dialog).queryByText(note)).not.toBeInTheDocument();
  });

  it("warns when none of a key's picked accounts is enabled", async () => {
    const off = mockDb.accounts.find((account) => !account.enabled);
    const on = mockDb.accounts.find((account) => account.enabled && account.email);
    if (!off || !on) throw new Error("missing seeded data");
    const { user } = renderWithProviders(<ApiPage />, { privacy: false });
    await screen.findAllByText("team-a");
    await user.click(screen.getByRole("button", { name: "Create API key" }));
    const dialog = await screen.findByRole("dialog");
    await toAccessStep(user, dialog);
    const warning = "None of these accounts is enabled, so the key's requests fail.";
    await user.click(scopeRadio(dialog, "Accounts", "Only selected"));
    await user.click(
      await within(dialog).findByRole("checkbox", { name: (name) => name.includes(off.email) }),
    );
    expect(within(dialog).getByText(warning)).toBeInTheDocument();
    await user.click(
      within(dialog).getByRole("checkbox", { name: (name) => name.includes(on.email) }),
    );
    expect(within(dialog).queryByText(warning)).not.toBeInTheDocument();
  });

  it("warns for a picked account that is on but silenced, as the pool leaves it out", async () => {
    const silenced = mockDb.accounts.find((account) => account.enabled && account.email);
    if (!silenced) throw new Error("missing seeded data");
    silenced.silent = true;
    const { user } = renderWithProviders(<ApiPage />, { privacy: false });
    await screen.findAllByText("team-a");
    await user.click(screen.getByRole("button", { name: "Create API key" }));
    const dialog = await screen.findByRole("dialog");
    await toAccessStep(user, dialog);
    await user.click(scopeRadio(dialog, "Accounts", "Only selected"));
    await user.click(
      await within(dialog).findByRole("checkbox", {
        name: (name) => name.includes(silenced.email),
      }),
    );
    expect(
      within(dialog).getByText("None of these accounts is enabled, so the key's requests fail."),
    ).toBeInTheDocument();
  });

  it("leaves the enabled-key check to the server while the key list failed to load", async () => {
    mockServer.use(
      http.get(apiUrl("/api-keys"), () => HttpResponse.json({ error: "boom" }, { status: 500 })),
    );
    const { user } = renderWithProviders(<ApiAccessCard />);
    await screen.findByText("Any client can call the proxy");
    await user.click(screen.getByRole("switch", { name: "Require an API key" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(settingsPosts).toEqual([{ requireApiKey: true }]);
    });
    expect(
      screen.queryByText("Create and enable at least one API key before you require one."),
    ).not.toBeInTheDocument();
  });

  it("lets the hint follow the switch and the footer flag the draft", async () => {
    const { user } = await renderPage();
    await screen.findByText("Any client can call the proxy");
    await user.click(screen.getByRole("switch", { name: "Require an API key" }));
    expect(screen.getByTestId("api-access-state")).toHaveTextContent(
      /^Clients must send an API key$/,
    );
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  });

  it("requires an API key with POST /settings {requireApiKey:true} only", async () => {
    for (const apiKey of mockDb.apiKeys) apiKey.enabled = apiKey.name === "local-dev";
    const { user } = await renderPage();
    await screen.findByText("Any client can call the proxy");
    const toggle = screen.getByRole("switch", { name: "Require an API key" });
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(settingsPosts).toEqual([{ requireApiKey: true }]);
    });
    expect(await screen.findByText("Clients must send an API key")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Saved" })).toBeInTheDocument();
    await expectAnnounced("Your settings were saved.");
  });

  it("shows a failed API access save in the card, and Try again sends the draft again", async () => {
    let fail = true;
    mockServer.use(
      http.post(apiUrl("/settings"), () =>
        fail ? HttpResponse.json({ error: "boom" }, { status: 500 }) : undefined,
      ),
    );
    for (const apiKey of mockDb.apiKeys) apiKey.enabled = apiKey.name === "local-dev";
    const { user } = await renderPage();
    await screen.findByText("Any client can call the proxy");
    await user.click(screen.getByRole("switch", { name: "Require an API key" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    const notice = await actionError();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    fail = false;
    await user.click(within(notice).getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(settingsPosts).toEqual([{ requireApiKey: true }]);
    });
    expect(await screen.findByRole("button", { name: "Saved" })).toBeInTheDocument();
    noActionError();
  });

  it("names a key card's limits and shows its last use as a live time", async () => {
    await renderPage();
    const cards = within(screen.getByRole("list", { name: "API keys" })).getAllByRole("listitem");
    const card = (name: string) => {
      const found = cards.find((item) => within(item).queryByText(name));
      if (!found) throw new Error(`no card for ${name}`);
      return found;
    };
    const limits = card("local-dev").querySelector('[data-slot="key-usage-unlimited"]');
    expect(limits).toHaveTextContent("Limits Unlimited");
    expect(card("local-dev")).toHaveTextContent("Never used");
    expect(row("local-dev").querySelector('[data-measure="tokens"]')).toHaveTextContent(
      /^0 \/ Unlimited$/,
    );
    const lastUsed = within(card("team-a")).getByText("5 minutes ago");
    expect(lastUsed.tagName).toBe("TIME");
    expect(lastUsed).toHaveAttribute("datetime");
    expect(card("team-a")).toHaveTextContent("Last used 5 minutes ago");
  });

  it("shows the seven endpoint URLs on window.location.origin", async () => {
    await renderPage();
    const list = screen.getByRole("list", { name: "Endpoints" });
    const urls = within(list)
      .getAllByRole("listitem")
      .map((item) => item.querySelector('[data-slot="endpoint-url"]')?.textContent);
    const origin = window.location.origin;
    expect(urls).toEqual([
      `${origin}/v1/messages`,
      `${origin}/v1/messages/count_tokens`,
      `${origin}/v1/chat/completions`,
      `${origin}/v1/responses`,
      `${origin}/v1/models`,
      `${origin}/v1/codex/models`,
      `${origin}/v1/stats`,
      `${origin}/v1/requests/{id}`,
    ]);
    expect(screen.getByRole("button", { name: "Copy Claude API endpoint" })).toBeInTheDocument();
  });

  it("builds the request for the picked API and language, SDK or plain HTTP", async () => {
    const { user } = await renderPage();
    const origin = window.location.origin;
    const request = () =>
      screen.getByRole("tabpanel", { name: "API request" }).querySelector("pre");
    expect(request()).toHaveTextContent(`curl "${origin}/v1/messages"`);
    expect(screen.queryByRole("switch", { name: /SDK/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: /Responses/ }));
    await user.click(screen.getByRole("radio", { name: "Python" }));
    const sdk = screen.getByRole("switch", { name: "OpenAI SDK" });
    expect(sdk).toBeChecked();
    expect(request()).toHaveTextContent(`base_url="${origin}/v1"`);
    expect(request()).toHaveTextContent("client.responses.create(");

    await user.click(sdk);
    expect(sdk).not.toBeChecked();
    expect(request()).toHaveTextContent(`"${origin}/v1/responses"`);
    expect(request()).toHaveTextContent("requests.post(");

    await user.click(screen.getByRole("radio", { name: /Messages/ }));
    expect(screen.getByRole("switch", { name: "Anthropic SDK" })).not.toBeChecked();
  });

  it("keeps the picks for the next visit", async () => {
    const first = await renderPage();
    await first.user.click(screen.getByRole("radio", { name: "Go" }));
    first.unmount();
    await renderPage();
    expect(screen.getByRole("radio", { name: "Go" })).toBeChecked();
    expect(screen.getByText("main.go")).toBeInTheDocument();
  });

  it("renders client snippets for this origin with the placeholder env var", async () => {
    const { user } = await renderPage();
    await user.click(screen.getByRole("tab", { name: "Codex" }));
    const panel = screen.getByRole("tabpanel", { name: "Codex" });
    expect(panel).toHaveTextContent(`base_url = "${window.location.origin}/v1"`);
    expect(panel).toHaveTextContent('env_key = "KIRO_API_KEY"');
  });

  it("keeps the inactive setup tabs out of the layout below xl, so the card follows the open tab", async () => {
    const { user } = await renderPage();
    await user.click(screen.getByRole("tab", { name: "Claude Code" }));
    const card = screen.getByRole("region", { name: "Client setup" });
    const panels = [...card.querySelectorAll<HTMLElement>("[role=tabpanel]")];
    expect(panels).toHaveLength(3);
    for (const panel of panels) {
      expect(panel).toHaveClass("[grid-area:1/1]", "max-xl:data-inactive:hidden");
    }
    await waitFor(() => {
      expect(panels.filter((panel) => !panel.hasAttribute("data-inactive"))).toHaveLength(1);
    });
    expect(panels.find((panel) => !panel.hasAttribute("data-inactive"))).toHaveTextContent(
      "ANTHROPIC_BASE_URL",
    );
  });
});

describe("Endpoints and Client setup given Require API key (the key holder's page)", () => {
  async function renderCards(requireApiKey: boolean, model?: string) {
    const result = renderWithProviders(
      <>
        <EndpointsCard requireApiKey={requireApiKey} />
        <ClientSnippetsCard model={model} requireApiKey={requireApiKey} />
      </>,
    );
    await screen.findByRole("list", { name: "Endpoints" });
    return result;
  }

  it("reads /admin/api/settings without the prop, as on the admin page", async () => {
    mockDb.settings.requireApiKey = false;
    renderWithProviders(
      <>
        <EndpointsCard />
        <ClientSnippetsCard />
      </>,
    );
    expect(await screen.findByRole("note")).toHaveTextContent(
      "API keys are not required now, so any value works.",
    );
    expect(screen.getByTestId("endpoints-auth-hint")).toHaveTextContent(
      /^API keys are not required now, so clients need no key\./,
    );
    expect(sent("GET", "/settings").length).toBeGreaterThan(0);
  });

  it("asks for a key when this page came through the public link, as every call there needs one", async () => {
    mockDb.settings.requireApiKey = false;
    mockDb.tunnel.pinned = {
      enabled: true,
      state: "running",
      url: "https://kiro.tail1234.ts.net",
      viaLink: true,
    };
    renderWithProviders(
      <>
        <EndpointsCard />
        <ClientSnippetsCard />
      </>,
    );
    await waitFor(() => {
      expect(screen.getByTestId("endpoints-auth-hint")).toHaveTextContent(
        /^Clients send an API key as Authorization: Bearer <key> or X-Api-Key: <key>\./,
      );
    });
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });

  it("reads no settings and speaks to the key holder while keys are required", async () => {
    mockDb.settings.requireApiKey = false;
    await renderCards(true);
    expect(screen.getByTestId("endpoints-auth-hint")).toHaveTextContent(
      /^Send your API key as Authorization: Bearer <key> or X-Api-Key: <key>\.$/,
    );
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    expect(requests.filter((r) => r.path.startsWith("/admin/api"))).toEqual([]);
  });

  it("gives the same key hint when keys are not required, and asks for the given model", async () => {
    mockDb.settings.requireApiKey = true;
    const { user } = await renderCards(false, "claude-haiku-4.5");
    expect(screen.getByTestId("endpoints-auth-hint")).toHaveTextContent(
      /^Send your API key as Authorization: Bearer <key> or X-Api-Key: <key>\.$/,
    );
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Client setup" })).toHaveTextContent(
      "Set KIRO_API_KEY to your API key first.",
    );
    const request = screen.getByRole("tabpanel", { name: "API request" }).querySelector("pre");
    expect(request).toHaveTextContent('"model": "claude-haiku-4.5"');
    await user.click(screen.getByRole("tab", { name: "Codex" }));
    expect(screen.getByRole("tabpanel", { name: "Codex" })).toHaveTextContent(
      'model = "claude-haiku-4.5"',
    );
    await user.click(screen.getByRole("tab", { name: "Claude Code" }));
    const claudeCode = screen.getByRole("tabpanel", { name: "Claude Code" });
    expect(claudeCode).toHaveTextContent('ANTHROPIC_DEFAULT_HAIKU_MODEL="claude-haiku-4.5"');
    expect(claudeCode).not.toHaveTextContent("claude-sonnet-4.5");
    expect(claudeCode).toHaveTextContent("The model lines pick a model your key can call.");
    expect(requests.filter((r) => r.path.startsWith("/admin/api"))).toEqual([]);
  });
});

function TagPicks({ initial }: { initial: string[] }): JSX.Element {
  const [tags, setTags] = useState(initial);
  return (
    <AccountPicks
      invalid={false}
      onSelectedChange={noop}
      onTagsChange={setTags}
      selected={[]}
      tags={tags}
    />
  );
}

function Models({ initial }: { initial: string[] }): JSX.Element {
  const [models, setModels] = useState(initial);
  return <ModelPicks onSelectedChange={setModels} selected={models} />;
}

describe("Account and model picks at their caps", () => {
  it("says why the other tags turn off once a key has the most it can pick", async () => {
    const tags = Array.from({ length: MAX_KEY_TAGS }, (_, index) => `tag-${String(index)}`);
    const { user } = renderWithProviders(<TagPicks initial={tags} />);
    const cap = "A key can pick at most 10 tags.";
    expect(await screen.findByText(cap)).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: /^tag-0/ }));
    expect(screen.queryByText(cap)).not.toBeInTheDocument();
  });

  it("says why the other models turn off once a key has the most it can allow", async () => {
    const models = Array.from({ length: MAX_KEY_MODELS }, (_, index) => `model-${String(index)}`);
    const { user } = renderWithProviders(<Models initial={models} />);
    const cap = "A key can allow at most 50 models.";
    expect(await screen.findByText(cap)).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "model-0" }));
    expect(screen.queryByText(cap)).not.toBeInTheDocument();
  });
});
