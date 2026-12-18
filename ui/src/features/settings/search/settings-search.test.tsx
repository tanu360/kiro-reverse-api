import { act, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { API_BASE } from "@/lib/api/client";
import { mockServer } from "@/lib/mocks/node";
import { renderApp, renderWithProviders } from "@/test/render";
import { SettingsPage } from "../settings-page";

/** A window `width` px wide: min-width and max-width queries answer for it. */
function setWidth(width: number): void {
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
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/**
 * The page lands on a result from another page each time its column grows. Here the test runs
 * those passes: the returned function runs every landing still watching.
 */
function stubLandingPasses(): () => void {
  const passes = new Set<() => void>();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      private readonly run: () => void;
      constructor(callback: ResizeObserverCallback) {
        this.run = () => callback([], this as unknown as ResizeObserver);
      }
      observe(): void {
        passes.add(this.run);
      }
      unobserve(): void {}
      disconnect(): void {
        passes.delete(this.run);
      }
    },
  );
  return () =>
    act(() => {
      for (const pass of passes) pass();
    });
}

/**
 * Waits until no card on the page is still a placeholder. A landing from search does nothing
 * before then, so a pass run sooner (a slow runner still loading another card) lands nowhere.
 */
async function cardsLoaded(): Promise<void> {
  await waitFor(() =>
    expect(document.querySelector("[data-section-loading]")).not.toBeInTheDocument(),
  );
}

/** A settings row's title, where a search result puts focus. */
function rowTitle(name: string): HTMLElement {
  return screen.getByText(name, { selector: "[data-row-title]" });
}

async function renderRequests() {
  const result = renderWithProviders(<SettingsPage page="requests" />);
  await screen.findByRole("switch", { name: "Allow overage" });
  return result;
}

describe("settings search on a wide screen", () => {
  it("sits at the end of the page tabs and opens a row on this page", async () => {
    setWidth(1440);
    const { user } = await renderRequests();
    const field = screen.getByRole("combobox", { name: "Search settings" });

    await user.type(field, "overage");
    const list = await screen.findByRole("listbox");
    expect(within(list).getByText("General")).toBeInTheDocument();
    expect(within(list).getByRole("option", { name: /Allow overage/ })).toBeInTheDocument();

    await user.keyboard("{Enter}");
    // Focus goes to the row's title with no ring; the card's edge is tinted for a moment.
    await waitFor(() => expect(rowTitle("Allow overage")).toHaveFocus());
    expect(document.getElementById("settings-usage")).toHaveAttribute("data-highlighted");
    // The field keeps the query, and focusing it again brings the list back.
    expect(field).toHaveValue("overage");
    await user.click(field);
    expect(await screen.findByRole("listbox")).toBeInTheDocument();
  });

  it("opens the first result on Enter after the list comes back on a kept query", async () => {
    setWidth(1440);
    const { user } = await renderRequests();
    const field = screen.getByRole("combobox", { name: "Search settings" });
    await user.type(field, "overage");
    await screen.findByRole("listbox");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());

    await user.click(field);
    await screen.findByRole("listbox");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(rowTitle("Allow overage")).toHaveFocus());
  });

  it("marks the words that matched in the title", async () => {
    setWidth(1440);
    const { user } = await renderRequests();
    await user.type(screen.getByRole("combobox", { name: "Search settings" }), "over allow");
    const option = await screen.findByRole("option", { name: /Allow overage/ });
    const marks = [...option.querySelectorAll("mark")].map((mark) => mark.textContent);
    expect(marks).toEqual(["Allow", "over"]);
  });

  it("says when nothing matches", async () => {
    setWidth(1440);
    const { user } = await renderRequests();
    await user.type(screen.getByRole("combobox", { name: "Search settings" }), "zzzz");
    expect(await screen.findByText("No settings match “zzzz”")).toBeInTheDocument();
  });

  it("closes the list on Escape and clears the field on a second Escape", async () => {
    setWidth(1440);
    const { user } = await renderRequests();
    const field = screen.getByRole("combobox", { name: "Search settings" });
    await user.type(field, "token");
    await screen.findByRole("listbox");

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    expect(field).toHaveValue("token");

    await user.keyboard("{Escape}");
    expect(field).toHaveValue("");
  });

  it("focuses the field on /", async () => {
    setWidth(1440);
    const { user } = await renderRequests();
    await user.keyboard("/");
    expect(screen.getByRole("combobox", { name: "Search settings" })).toHaveFocus();
  });

  it("opens a result on another page at its row, keeping the query", async () => {
    setWidth(1440);
    const runPasses = stubLandingPasses();
    const { user, router } = await renderApp("/settings");
    await screen.findByRole("switch", { name: "Allow overage" });

    await user.type(screen.getByRole("combobox", { name: "Search settings" }), "preferred");
    const option = await screen.findByRole("option", { name: /Preferred endpoint/ });
    // Memory history leaves the window's URL alone; the browser's would carry the hash, which
    // the landing reads.
    window.location.hash = "settings-endpoint";
    await user.click(option);

    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/server"));
    expect(router.state.location.hash).toBe("settings-endpoint");
    expect(screen.getByRole("combobox", { name: "Search settings" })).toHaveValue("preferred");

    await screen.findByText("Preferred endpoint");
    await cardsLoaded();
    runPasses();
    const row = screen
      .getByText("Preferred endpoint")
      .closest<HTMLElement>('[data-slot="settings-row"]');
    expect(row).not.toBeNull();
    expect(row?.contains(document.activeElement)).toBe(true);
    window.location.hash = "";
  });

  it("scrolls to a result on another page once, after that page's cards load", async () => {
    setWidth(1440);
    const runPasses = stubLandingPasses();
    // The metrics card on the Server page loads only when the test lets it.
    let load = () => {};
    const loaded = new Promise<void>((resolve) => {
      load = resolve;
    });
    mockServer.use(
      http.get(`${API_BASE}/metrics`, async () => {
        await loaded;
        return HttpResponse.json({ enabled: false, token: "", path: "/metrics" });
      }),
    );
    const { user, router } = await renderApp("/settings");
    await screen.findByRole("switch", { name: "Allow overage" });
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});

    await user.type(screen.getByRole("combobox", { name: "Search settings" }), "preferred");
    const option = await screen.findByRole("option", { name: /Preferred endpoint/ });
    window.location.hash = "settings-endpoint";
    await user.click(option);
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/server"));
    await screen.findByText("Preferred endpoint");

    // A glide begun while a card is still a placeholder would stop and start as it grows.
    runPasses();
    expect(scrollTo).not.toHaveBeenCalled();

    load();
    await cardsLoaded();
    runPasses();
    runPasses();
    expect(scrollTo).toHaveBeenCalledTimes(1);
    window.location.hash = "";
  });

  it("opens a whole card on another page with focus on its heading", async () => {
    setWidth(1440);
    const runPasses = stubLandingPasses();
    const { user, router } = await renderApp("/settings");
    await screen.findByRole("switch", { name: "Allow overage" });

    await user.type(screen.getByRole("combobox", { name: "Search settings" }), "outbound");
    const option = await screen.findByRole("option", { name: /^Outbound proxy/ });
    window.location.hash = "settings-outbound-proxy";
    await user.click(option);

    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/server"));
    const heading = await screen.findByRole("heading", { name: "Outbound proxy" });
    await cardsLoaded();
    runPasses();
    expect(heading).toHaveFocus();
    window.location.hash = "";
  });
});

describe("settings search on a phone", () => {
  it("opens from a button at the tabs' end and folds back after a pick", async () => {
    setWidth(390);
    const { user } = await renderRequests();
    expect(screen.queryByRole("combobox", { name: "Search settings" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Search settings" }));
    const field = screen.getByRole("combobox", { name: "Search settings" });
    expect(field).toHaveFocus();
    expect(screen.queryByRole("tab", { name: "General" })).not.toBeInTheDocument();

    await user.type(field, "overage");
    await user.click(await screen.findByRole("option", { name: /Allow overage/ }));
    expect(screen.getByRole("tab", { name: "General" })).toBeInTheDocument();
    expect(rowTitle("Allow overage")).toHaveFocus();
  });

  it("closes and clears on Cancel", async () => {
    setWidth(390);
    const { user } = await renderRequests();
    await user.click(screen.getByRole("button", { name: "Search settings" }));
    await user.type(screen.getByRole("combobox", { name: "Search settings" }), "token");
    // While the list is open, the page behind it is hidden from screen readers; a tap still works.
    await user.click(screen.getByText("Cancel"));
    expect(screen.getByRole("tab", { name: "General" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Search settings" })).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Search settings" }));
    expect(screen.getByRole("combobox", { name: "Search settings" })).toHaveValue("");
  });
});
