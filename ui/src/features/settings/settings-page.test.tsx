import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { describe, expect, it, vi } from "vitest";
import { mockDb } from "@/lib/mocks/db";
import { seedModelMappings } from "@/lib/mocks/fixtures";
import { apiUrl } from "@/lib/mocks/http";
import { mockServer } from "@/lib/mocks/node";
import { pasteText } from "@/test/dom";
import { mockMatchMedia } from "@/test/match-media";
import { trackWrites } from "@/test/requests";
import { expectAnnounced, renderPage, section } from "@/test/settings-page";
import { SECTION_ID } from "./sections/sections";

const writes = trackWrites();

describe("SettingsPage", () => {
  it("marks the prompt filter On while only Strip boundary markers is on", async () => {
    mockDb.promptFilter = {
      ...mockDb.promptFilter,
      filterClaudeCode: false,
      filterEnvNoise: false,
      filterStripBoundaries: true,
      rules: [],
    };
    await renderPage("security");
    const nav = screen.getByRole("navigation", { name: "Settings sections" });
    const link = within(nav).getByRole("link", { name: /Prompt filter/ });
    await waitFor(() => {
      expect(link).toHaveTextContent("On");
    });
  });

  it("shows a cut section name whole when the keyboard reaches its link, not only on hover", async () => {
    mockMatchMedia((query) => query.includes("min-width: 1280px"));
    const cut = (element: Element) =>
      element.classList.contains("truncate") && element.textContent === "Stream integrity";
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return cut(this) ? 200 : 0;
    });
    try {
      const { user } = await renderPage();
      const nav = screen.getByRole("navigation", { name: "Settings sections" });
      const link = within(nav).getByRole("link", { name: /^Stream integrity/ });
      let tabs = 0;
      while (document.activeElement !== link && tabs < 60) {
        await user.tab();
        tabs += 1;
      }
      expect(link).toHaveFocus();
      await waitFor(() => {
        expect(document.querySelector("[data-slot=tooltip-popup]")).toHaveTextContent(
          "Stream integrity",
        );
      });

      await user.tab();
      await waitFor(() => {
        expect(document.querySelector("[data-slot=tooltip-popup]")).toBeNull();
      });
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("saves the Usage switch as it is flipped, with no Save of its own", async () => {
    const { user } = await renderPage();
    const usage = section(SECTION_ID.usage);
    expect(within(usage).queryByRole("button", { name: "Save" })).not.toBeInTheDocument();

    const toggle = within(usage).getByRole("switch", { name: "Allow overage" });
    await user.click(toggle);

    await expectAnnounced("Your settings were saved.");
    expect(await writes()).toEqual([
      { method: "POST", path: "/settings", body: { allowOverUsage: true } },
    ]);
    expect(mockDb.settings.allowOverUsage).toBe(true);
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(toggle).toHaveFocus();
  });

  it("puts a switch back when its save fails", async () => {
    mockServer.use(
      http.post(apiUrl("/settings"), () =>
        HttpResponse.json({ error: "settings store unavailable" }, { status: 500 }),
      ),
    );
    const { user } = await renderPage();
    const toggle = within(section(SECTION_ID.routing)).getByRole("switch", {
      name: "Keep conversations on one account",
    });
    expect(toggle).toHaveAttribute("aria-checked", "true");

    await user.click(toggle);

    expect(await within(section(SECTION_ID.routing)).findByRole("alert")).toHaveTextContent(
      "settings store unavailable",
    );
    await waitFor(() => {
      expect(toggle).toHaveAttribute("aria-checked", "true");
    });
  });

  it("sends only the Auto-continue fields on its Save", async () => {
    const { user } = await renderPage();
    const card = section(SECTION_ID.autoContinue);
    const save = within(card).getByRole("button", { name: "Save" });
    expect(save).toHaveAttribute("aria-disabled", "true");

    await user.click(
      within(card).getByRole("switch", { name: "Continue answers cut off by the output limit" }),
    );
    await user.click(save);

    await expectAnnounced("Your settings were saved.");
    expect(await writes()).toEqual([
      { method: "POST", path: "/settings", body: { autoContinue: true, autoContinueMax: 3 } },
    ]);
    expect(mockDb.settings.autoContinue).toBe(true);
  });

  it("shows a field error for 11 continuations and sends nothing", async () => {
    const { user } = await renderPage();
    const card = section(SECTION_ID.autoContinue);
    const input = within(card).getByLabelText("Maximum continuations per answer");
    expect(
      within(card).getByText(/^Kiro stops a single answer at about 8,192 output/),
    ).toBeVisible();

    await user.click(
      within(card).getByRole("switch", { name: "Continue answers cut off by the output limit" }),
    );
    await user.clear(input);
    await user.type(input, "11");
    await user.click(within(card).getByRole("button", { name: "Save" }));

    expect(
      await within(card).findByText(
        "Maximum continuations must be a whole number between 1 and 10.",
      ),
    ).toBeInTheDocument();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(await writes()).toEqual([]);
  });

  it("image resize card saves the toggle and limits and rejects out-of-range values", async () => {
    const { user } = await renderPage();
    const card = section(SECTION_ID.imageResize);
    const toggle = within(card).getByRole("switch", {
      name: "Shrink large images before sending them",
    });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    const dimension = within(card).getByLabelText("Maximum width or height");
    const size = within(card).getByLabelText("Maximum file size");
    expect(
      within(card).getByText(
        "In pixels, between 256 and 4,096. Claude scales larger images down to about 1,568 pixels anyway.",
      ),
    ).toBeInTheDocument();
    expect(within(card).getByText(/^In KB, between 50 and 4,096\./)).toBeInTheDocument();

    await user.clear(dimension);
    await user.type(dimension, "4097");
    await user.clear(size);
    await user.type(size, "49");
    await user.click(within(card).getByRole("button", { name: "Save" }));

    expect(
      await within(card).findByText(
        "Maximum width or height must be a whole number between 256 and 4,096.",
      ),
    ).toBeInTheDocument();
    expect(
      within(card).getByText("Maximum file size must be a whole number between 50 and 4,096."),
    ).toBeInTheDocument();
    expect(dimension).toHaveAttribute("aria-invalid", "true");
    expect(size).toHaveAttribute("aria-invalid", "true");
    expect(await writes()).toEqual([]);

    await user.clear(dimension);
    await user.type(dimension, "1024");
    await user.clear(size);
    await user.type(size, "300");
    await user.click(toggle);
    await user.click(within(card).getByRole("button", { name: "Save" }));

    await expectAnnounced("Your settings were saved.");
    expect(await writes()).toEqual([
      {
        method: "POST",
        path: "/settings",
        body: { imageResize: false, imageResizeMaxDimension: 1024, imageResizeMaxKB: 300 },
      },
    ]);
    expect(mockDb.settings.imageResize).toBe(false);
    expect(mockDb.settings.imageResizeMaxKB).toBe(300);
  });

  it("sends the default suffix when the Thinking suffix is empty", async () => {
    const { user } = await renderPage();
    const card = section(SECTION_ID.thinking);

    await user.clear(within(card).getByLabelText("Trigger suffix"));
    await user.click(within(card).getByRole("button", { name: "Save" }));

    await expectAnnounced("Your settings were saved.");
    expect(await writes()).toEqual([
      {
        method: "POST",
        path: "/thinking",
        body: { suffix: "-thinking", openaiFormat: "reasoning_content", claudeFormat: "thinking" },
      },
    ]);
    expect(within(card).getByLabelText("Trigger suffix")).toHaveValue("-thinking");
  });

  describe("model mappings", () => {
    function mappingTexts(card: HTMLElement): string[] {
      return within(card)
        .getAllByRole("listitem")
        .map((row) =>
          [...row.querySelectorAll("[translate='no']")]
            .map((name) => name.textContent)
            .join(" -> "),
        );
    }

    async function openRowMenu(
      user: Awaited<ReturnType<typeof renderPage>>["user"],
      card: HTMLElement,
      n: number,
    ) {
      await user.click(within(card).getByRole("button", { name: `Mapping ${String(n)} actions` }));
    }

    it("adds a mapping at the top through the editor", async () => {
      const { user } = await renderPage();
      const card = section(SECTION_ID.modelMappings);
      expect(within(card).getAllByRole("listitem")).toHaveLength(seedModelMappings().length);

      await user.click(within(card).getByRole("button", { name: "Add mapping" }));
      const dialog = await screen.findByRole("dialog", { name: "Add mapping" });
      const apply = within(dialog).getByRole("button", { name: "Add mapping" });
      expect(apply).toBeDisabled();
      await pasteText(user, within(dialog).getByLabelText("Model name contains"), "my-model");
      expect(apply).toBeDisabled();
      await pasteText(user, within(dialog).getByLabelText("Map to"), "claude-opus-5");
      await user.click(apply);
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });

      const texts = mappingTexts(card);
      expect(texts).toHaveLength(seedModelMappings().length + 1);
      expect(texts[0]).toBe("my-model -> claude-opus-5");
      expect(texts[1]).toBe("claude-opus -> claude-sonnet-4.5");
      expect(await writes()).toEqual([]);
    });

    it("maps the server's index back to the offending row and focuses it", async () => {
      const { user } = await renderPage();
      const card = section(SECTION_ID.modelMappings);

      await user.click(within(card).getByRole("button", { name: "Add mapping" }));
      const dialog = await screen.findByRole("dialog", { name: "Add mapping" });
      await user.type(within(dialog).getByLabelText("Model name contains"), "GPT-5");
      await user.type(within(dialog).getByLabelText("Map to"), "claude-opus-5{Enter}");
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });
      await user.click(within(card).getByRole("button", { name: "Save" }));

      const reason = "gpt-5 is mapped more than once.";
      expect(await within(card).findByText(reason)).toBeInTheDocument();
      expect(card.querySelector('[data-slot="action-error"]')).toBeNull();
      await waitFor(() => {
        expect(
          document.querySelector('[data-slot="live-announcer"] [aria-live="assertive"]'),
        ).toHaveTextContent(reason);
      });

      const [write] = await writes("/model-mappings");
      const sent = (write.body as { mappings: unknown[] }).mappings;
      expect(sent).toHaveLength(seedModelMappings().length + 1);
      expect(sent[0]).toEqual({ key: "GPT-5", value: "claude-opus-5" });

      const rows = within(card).getAllByRole("listitem");
      expect(rows[5]).toHaveAttribute("data-error", "true");
      expect(rows[5]).toHaveTextContent("gpt-5");
      await waitFor(() => {
        expect(within(rows[5]).getByRole("button", { name: "Mapping 6 actions" })).toHaveFocus();
      });
    });

    it("saves the order changed through Move down", async () => {
      const { user } = await renderPage();
      const card = section(SECTION_ID.modelMappings);

      await openRowMenu(user, card, 1);
      expect(await screen.findByRole("menuitem", { name: "Move up" })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      await user.click(screen.getByRole("menuitem", { name: "Move down" }));
      await user.click(within(card).getByRole("button", { name: "Save" }));

      await expectAnnounced("Your settings were saved.");
      const [write] = await writes("/model-mappings");
      const seed = seedModelMappings();
      expect((write.body as { mappings: unknown[] }).mappings).toEqual([
        seed[1],
        seed[0],
        ...seed.slice(2),
      ]);
    });

    it("filters the list by either side and keeps each row's number", async () => {
      const rules = [
        ...seedModelMappings(),
        { key: "gpt-4o", value: "claude-sonnet-4.5" },
        { key: "gpt-4o-mini", value: "claude-haiku-4.5" },
        { key: "o3", value: "claude-sonnet-4.5" },
        { key: "default", value: "auto" },
      ];
      mockServer.use(
        http.get(apiUrl("/model-mappings"), () => HttpResponse.json({ mappings: rules })),
      );
      const { user } = await renderPage();
      const card = section(SECTION_ID.modelMappings);
      const needle = "claude-haiku-4.5";

      await user.type(within(card).getByRole("searchbox", { name: "Filter mappings" }), needle);

      const expected = rules.filter(
        (rule) => rule.key.includes(needle) || rule.value.includes(needle),
      );
      expect(mappingTexts(card)).toEqual(expected.map((rule) => `${rule.key} -> ${rule.value}`));
      expect(within(card).queryByRole("button", { name: "Drag to reorder" })).toBeNull();
    });
  });
});
