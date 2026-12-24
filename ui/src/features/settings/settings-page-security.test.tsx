import { act, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { describe, expect, it, vi } from "vitest";
import { queryKeys } from "@/lib/api/query-keys";
import { REMEMBER_KEY, setSession, TOKEN_KEY } from "@/lib/auth/session";
import { mockDb } from "@/lib/mocks/db";
import { apiUrl } from "@/lib/mocks/http";
import { mockServer } from "@/lib/mocks/node";
import { noop } from "@/lib/utils";
import { pasteText } from "@/test/dom";
import { trackWrites } from "@/test/requests";
import { expectAnnounced, renderPage, section } from "@/test/settings-page";
import { SECTION_ID } from "./sections/sections";

const writes = trackWrites();

describe("SettingsPage security and refetches", () => {
  describe("danger zone", () => {
    it("resets the statistics after confirmation, and the button says it is done", async () => {
      const { user } = await renderPage("security");
      const card = section(SECTION_ID.dangerZone);
      const reset = within(card).getByRole("button", { name: "Reset statistics" });

      await user.click(reset);
      const dialog = await screen.findByRole("alertdialog");
      await user.click(within(dialog).getByRole("button", { name: "Reset" }));

      await expectAnnounced("The statistics were reset.");
      expect(reset).toHaveTextContent("Done");
      expect(await writes()).toEqual([{ method: "POST", path: "/stats/reset", body: null }]);
    });

    it("shows a failed reset under its row, and Try again resets without asking", async () => {
      let fail = true;
      mockServer.use(
        http.post(apiUrl("/stats/reset"), () =>
          fail ? HttpResponse.json({ error: "store busy" }, { status: 500 }) : undefined,
        ),
      );
      const { user } = await renderPage("security");
      const card = section(SECTION_ID.dangerZone);
      const reset = within(card).getByRole("button", { name: "Reset statistics" });
      await user.click(reset);
      await user.click(
        within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Reset" }),
      );

      const notice = await within(card).findByRole("alert");
      expect(notice).toHaveTextContent(/^store busy$/);
      fail = false;
      await user.click(within(notice).getByRole("button", { name: "Try again" }));

      await expectAnnounced("The statistics were reset.");
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(within(card).queryByRole("alert")).not.toBeInTheDocument();
      expect(reset).toHaveFocus();
    });
  });

  describe("admin password", () => {
    it("rejects 7 characters without a request", async () => {
      const { user } = await renderPage("security");
      const card = section(SECTION_ID.adminPassword);

      await user.click(within(card).getByRole("button", { name: "Change password" }));
      expect(within(card).getByText("Enter a new password.")).toBeInTheDocument();

      await user.type(within(card).getByLabelText("New password"), "1234567");
      await user.click(within(card).getByRole("button", { name: "Change password" }));

      expect(within(card).getByText("Password must be at least 8 characters.")).toBeInTheDocument();
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(await writes()).toEqual([]);
    });

    it("changes the password after confirmation and signs in again", async () => {
      const { user } = await renderPage("security");
      act(() => {
        setSession({ token: "mock-before", expiresAt: Date.now() + 3_600_000, remember: true });
      });
      const card = section(SECTION_ID.adminPassword);

      await pasteText(user, within(card).getByLabelText("New password"), "correct horse");
      await user.click(within(card).getByRole("button", { name: "Change password" }));
      const dialog = await screen.findByRole("alertdialog");
      expect(within(dialog).getByText("Change the admin password?")).toBeInTheDocument();
      expect(within(dialog).getByText("All other signed-in sessions end.")).toBeInTheDocument();
      await user.click(within(dialog).getByRole("button", { name: "Change password" }));

      await expectAnnounced("Your password was changed.");
      expect(within(card).getByRole("button", { name: "Saved" })).toBeInTheDocument();
      expect(await writes()).toEqual([
        { method: "POST", path: "/settings", body: { password: "correct horse" } },
        { method: "POST", path: "/session", body: { password: "correct horse", remember: true } },
      ]);
      const token = localStorage.getItem(TOKEN_KEY);
      expect(token).toMatch(/^mock-/);
      expect(token).not.toBe("mock-before");
      expect(localStorage.getItem(REMEMBER_KEY)).toBe("1");
      expect(sessionStorage.getItem(TOKEN_KEY)).toBeNull();
      expect(within(card).getByLabelText("New password")).toHaveValue("");
    });
  });

  describe("outbound proxy", () => {
    async function openEditor(user: Awaited<ReturnType<typeof renderPage>>["user"]) {
      const card = section(SECTION_ID.outboundProxy);
      await user.click(within(card).getByRole("button", { name: "Edit" }));
      return screen.findByRole("dialog", { name: "Edit proxy" });
    }

    it("shows the saved route and requires a host and port before it saves", async () => {
      const { user } = await renderPage("server");
      const card = section(SECTION_ID.outboundProxy);
      expect(within(card).getByText("Via SOCKS5")).toBeInTheDocument();
      expect(within(card).getByText("Signs in as user")).toBeInTheDocument();

      const dialog = await openEditor(user);
      await user.clear(within(dialog).getByLabelText("Host"));
      await user.click(within(dialog).getByRole("button", { name: "Save" }));

      expect(within(dialog).getByText("Enter a proxy host.")).toBeInTheDocument();
      expect(await writes()).toEqual([]);
    });

    it("refuses a host with a port or a space in the field, as the server would", async () => {
      const { user } = await renderPage("server");
      const dialog = await openEditor(user);
      const host = within(dialog).getByLabelText("Host");
      const port = within(dialog).getByLabelText("Port");

      await user.clear(host);
      await pasteText(user, host, "1.2.3.4:8080");
      await user.clear(port);
      await user.type(port, "9");
      await user.click(within(dialog).getByRole("button", { name: "Save" }));
      expect(
        within(dialog).getByText("Put the port in the Port field, not after the host."),
      ).toBeInTheDocument();

      await user.clear(host);
      await pasteText(user, host, "exa mple.com");
      await user.click(within(dialog).getByRole("button", { name: "Save" }));
      expect(
        within(dialog).getByText("Enter a host name or IP address with no spaces or slashes."),
      ).toBeInTheDocument();
      expect(await writes()).toEqual([]);
    });

    it("shows the server's refusal in the dialog", async () => {
      mockServer.use(
        http.post(apiUrl("/proxy"), () =>
          HttpResponse.json(
            { error: "invalid proxy: url needs a port", code: "proxy_url_invalid" },
            { status: 400 },
          ),
        ),
      );
      const { user } = await renderPage("server");
      const dialog = await openEditor(user);
      await user.click(within(dialog).getByRole("button", { name: "Save" }));

      const notice = await within(dialog).findByRole("alert");
      expect(notice).toHaveTextContent(/^The proxy URL needs a host and a port from 1 to 65535/);
      expect(
        notice.compareDocumentPosition(within(dialog).getByRole("button", { name: "Save" })) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      await user.type(within(dialog).getByLabelText("Host"), "x");
      expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    });

    it("sends the encoded URL from the editor and shows the new route", async () => {
      const { user } = await renderPage("server");
      const card = section(SECTION_ID.outboundProxy);
      const dialog = await openEditor(user);
      expect(within(dialog).getByLabelText("Password")).toHaveValue("p@ss");

      await user.clear(within(dialog).getByLabelText("Host"));
      await pasteText(user, within(dialog).getByLabelText("Host"), "proxy.example");
      await user.clear(within(dialog).getByLabelText("Username"));
      await user.type(within(dialog).getByLabelText("Username"), "us@r");
      await user.clear(within(dialog).getByLabelText("Password"));
      await user.type(within(dialog).getByLabelText("Password"), "p:ss");
      await user.click(within(dialog).getByRole("button", { name: "Save" }));

      await expectAnnounced("Your settings were saved.");
      expect(await writes()).toEqual([
        {
          method: "POST",
          path: "/proxy",
          body: { proxyURL: "socks5://us%40r:p%3Ass@proxy.example:1080" },
        },
      ]);
      await waitFor(() => {
        expect(screen.queryByRole("dialog", { name: "Edit proxy" })).not.toBeInTheDocument();
      });
      expect(within(card).getByText("proxy.example:1080")).toBeInTheDocument();
      expect(within(card).getByText("Signs in as us@r")).toBeInTheDocument();
    });

    it("removes the proxy after confirmation", async () => {
      const { user } = await renderPage("server");
      const card = section(SECTION_ID.outboundProxy);

      await user.click(within(card).getByRole("button", { name: "Remove proxy" }));
      const confirm = await screen.findByRole("alertdialog");
      await user.click(within(confirm).getByRole("button", { name: "Remove proxy" }));

      await expectAnnounced("Your settings were saved.");
      expect(await writes()).toEqual([{ method: "POST", path: "/proxy", body: { proxyURL: "" } }]);
      expect(await within(card).findByText("Direct connection")).toBeInTheDocument();
      await waitFor(() => {
        expect(within(card).getByRole("button", { name: "Set up proxy" })).toHaveFocus();
      });
    });

    it("moves focus to Set up once a removal goes through, from Try again too", async () => {
      let fail = true;
      mockServer.use(
        http.post(apiUrl("/proxy"), () =>
          fail ? HttpResponse.json({ error: "store busy" }, { status: 500 }) : undefined,
        ),
      );
      const { user } = await renderPage("server");
      const card = section(SECTION_ID.outboundProxy);
      await user.click(within(card).getByRole("button", { name: "Remove proxy" }));
      const confirm = await screen.findByRole("alertdialog");
      await user.click(within(confirm).getByRole("button", { name: "Remove proxy" }));

      const notice = await within(card).findByRole("alert");
      fail = false;
      await user.click(within(notice).getByRole("button", { name: "Try again" }));

      const setUp = await within(card).findByRole("button", { name: "Set up proxy" });
      await waitFor(() => {
        expect(setUp).toHaveFocus();
      });
    });

    it("drops a failed removal's notice once the route is removed elsewhere", async () => {
      mockServer.use(
        http.post(apiUrl("/proxy"), () =>
          HttpResponse.json({ error: "store busy" }, { status: 500 }),
        ),
      );
      const { user, queryClient } = await renderPage("server");
      const card = section(SECTION_ID.outboundProxy);
      await user.click(within(card).getByRole("button", { name: "Remove proxy" }));
      const confirm = await screen.findByRole("alertdialog");
      await user.click(within(confirm).getByRole("button", { name: "Remove proxy" }));
      await within(card).findByRole("alert");

      mockDb.proxy = { proxyURL: "" };
      await queryClient.invalidateQueries({ queryKey: queryKeys.settings.proxy() });
      expect(await within(card).findByText("Direct connection")).toBeInTheDocument();
      expect(within(card).queryByRole("alert")).not.toBeInTheDocument();
    });

    it("keeps a save on its way busy when the dialog is closed and opened again", async () => {
      let land: () => void = noop;
      mockServer.use(
        http.post(apiUrl("/proxy"), async () => {
          await new Promise<void>((resolve) => {
            land = resolve;
          });
          return undefined;
        }),
      );
      const { user } = await renderPage("server");
      let dialog = await openEditor(user);
      await user.click(within(dialog).getByRole("button", { name: "Save" }));
      expect(await within(dialog).findByRole("button", { name: /Saving/ })).toBeInTheDocument();
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
      await waitFor(() => {
        expect(screen.queryByRole("dialog", { name: "Edit proxy" })).not.toBeInTheDocument();
      });

      dialog = await openEditor(user);
      expect(within(dialog).getByRole("button", { name: /Saving/ })).toBeInTheDocument();
      land();
      await expectAnnounced("Your settings were saved.");
      expect(await writes()).toHaveLength(1);
    });
  });

  it("adds a rule in the editor, hints at a bad regex and still saves it", async () => {
    const { user } = await renderPage("security");
    const card = section(SECTION_ID.promptFilter);
    expect(within(card).getAllByRole("listitem")).toHaveLength(2);

    await user.click(within(card).getByRole("button", { name: "Add rule" }));
    const dialog = await screen.findByRole("dialog", { name: "Add rule" });
    const apply = within(dialog).getByRole("button", { name: "Add rule" });
    expect(apply).toBeDisabled();
    await user.click(within(dialog).getByRole("combobox", { name: "Type" }));
    await user.click(await screen.findByRole("option", { name: "Regex" }));
    await user.type(within(dialog).getByLabelText("Match"), "(");
    expect(
      within(dialog).getByText("This regex does not compile; the proxy skips it."),
    ).toBeInTheDocument();
    await user.click(apply);
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(await writes("/prompt-filter")).toHaveLength(0);

    const rules = within(card).getAllByRole("listitem");
    expect(rules).toHaveLength(3);
    const added = rules[2];
    expect(added).toHaveAccessibleName("Rule 3");
    expect(
      within(added).getByText("This regex does not compile; the proxy skips it."),
    ).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Save" }));

    await expectAnnounced("Your settings were saved.");
    const [write] = await writes("/prompt-filter");
    const body = write.body as { rules: Record<string, unknown>[] };
    expect(Object.keys(body).sort()).toEqual([
      "filterClaudeCode",
      "filterEnvNoise",
      "filterStripBoundaries",
      "rules",
    ]);
    expect(body.rules).toHaveLength(3);
    expect(body.rules[0].name).toBe("Hide internal hostnames");
    expect(body.rules[2]).toMatchObject({
      type: "regex",
      match: "(",
      replace: "",
      enabled: true,
      name: "",
    });
    expect(body.rules[2].id).toMatch(/^rule-\d+$/);
  });

  it("edits and deletes a rule from its menu, and switches every filter at once", async () => {
    const { user } = await renderPage("security");
    const card = section(SECTION_ID.promptFilter);
    const [first] = within(card).getAllByRole("listitem");

    await user.click(
      within(first).getByRole("button", { name: "Rule actions: Hide internal hostnames" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Edit rule" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit rule" });
    const name = within(dialog).getByLabelText("Rule name");
    await user.clear(name);
    await user.type(name, "Hosts{Enter}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(within(card).getAllByRole("listitem")[0]).toHaveTextContent("Hosts");

    await user.click(
      within(card).getByRole("button", { name: "Rule actions: Drop telemetry lines" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Delete rule" }));
    expect(within(card).getAllByRole("listitem")).toHaveLength(1);
    expect(within(card).getByRole("button", { name: "Add rule" })).toHaveFocus();

    const all = within(card).getByRole("checkbox", { name: "All filters and rules" });
    expect(all).toHaveAccessibleDescription("1 of 4 filters on");
    expect(all).toHaveAttribute("aria-checked", "mixed");
    await user.click(all);
    expect(all).toBeChecked();
    for (const control of within(card).getAllByRole("switch")) expect(control).toBeChecked();
    await user.click(within(card).getByRole("button", { name: "Save" }));

    await expectAnnounced("Your settings were saved.");
    const [write] = await writes("/prompt-filter");
    expect(write.body).toMatchObject({
      filterClaudeCode: true,
      filterEnvNoise: true,
      filterStripBoundaries: true,
      rules: [{ name: "Hosts", enabled: true }],
    });
  });

  it("resets statistics after confirmation and refreshes request views", async () => {
    const { user, queryClient } = await renderPage("security");
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const card = section(SECTION_ID.dangerZone);

    await user.click(within(card).getByRole("button", { name: "Reset statistics" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).getByText(
        "Request history and error logs are deleted. Per-account and per-key usage stay. This cannot be undone.",
      ),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Reset" }));

    expect(await screen.findByText("The statistics were reset.")).toBeInTheDocument();
    expect(await writes()).toEqual([{ method: "POST", path: "/stats/reset", body: null }]);
    expect(mockDb.requests).toEqual([]);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.status });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.observe.all });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.requests.all });
  });

  it("keeps a dirty card when a refetch brings a new server copy", async () => {
    const { user, queryClient } = await renderPage();
    const card = section(SECTION_ID.thinking);
    const suffix = within(card).getByLabelText("Trigger suffix");

    await user.clear(suffix);
    await user.type(suffix, "-local");
    mockDb.thinking.suffix = "-server";
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.settings.thinking() });
    });

    expect(await within(card).findByText("Changed on the server")).toBeInTheDocument();
    expect(suffix).toHaveValue("-local");

    await user.click(within(card).getByRole("button", { name: "Reload" }));
    expect(within(card).getByLabelText("Trigger suffix")).toHaveValue("-server");
    expect(within(card).queryByText("Changed on the server")).not.toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Save" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("keeps the cards and their unsaved edits when a refetch fails", async () => {
    const { user, queryClient } = await renderPage();
    const thinking = section(SECTION_ID.thinking);
    const suffix = within(thinking).getByLabelText("Trigger suffix");
    await user.clear(suffix);
    await user.type(suffix, "-local");
    const autoContinue = screen.getByRole("switch", {
      name: "Continue answers cut off by the output limit",
    });
    await user.click(autoContinue);

    mockServer.use(
      http.get(apiUrl("/thinking"), () => HttpResponse.json({ error: "down" }, { status: 500 })),
      http.get(apiUrl("/settings"), () => HttpResponse.json({ error: "down" }, { status: 500 })),
    );
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.settings.all });
    });

    expect(await screen.findByText("Could not load settings")).toBeInTheDocument();
    expect(within(section(SECTION_ID.thinking)).getByLabelText("Trigger suffix")).toHaveValue(
      "-local",
    );
    expect(
      screen.getByRole("switch", { name: "Continue answers cut off by the output limit" }),
    ).toHaveAttribute("aria-checked", "true");
    expect(section(SECTION_ID.autoContinue)).toBeVisible();
    expect(screen.queryByText("Could not load this section")).not.toBeInTheDocument();
  });

  it("lets a clean card take a refetched server copy", async () => {
    const { queryClient } = await renderPage();
    mockDb.settings.allowOverUsage = true;
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.settings.general() });
    });
    await waitFor(() => {
      expect(screen.getByRole("switch", { name: "Allow overage" })).toHaveAttribute(
        "aria-checked",
        "true",
      );
    });
  });
});
