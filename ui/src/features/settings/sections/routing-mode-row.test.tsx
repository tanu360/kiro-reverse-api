import { screen, waitFor, within } from "@testing-library/react";
import { delay, HttpResponse, http } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import { queryKeys } from "@/lib/api/query-keys";
import type { Settings } from "@/lib/api/types";
import { mockDb } from "@/lib/mocks/db";
import { apiUrl } from "@/lib/mocks/http";
import { mockServer } from "@/lib/mocks/node";
import { renderWithProviders } from "@/test/render";
import { RoutingCard } from "./routing-card";

/** Records every POST /settings body, then lets the shared mock answer it. */
function capturePosts(): unknown[] {
  const bodies: unknown[] = [];
  mockServer.use(
    http.post(apiUrl("/settings"), async ({ request }) => {
      bodies.push(await request.clone().json());
      return undefined;
    }),
  );
  return bodies;
}

/** A line read out by the app's live region (announce()), not a visible notice. */
async function expectAnnounced(text: string): Promise<void> {
  const line = await screen.findByText(text);
  expect(line.closest('[data-slot="live-announcer"]')).not.toBeNull();
}

async function renderCard() {
  const view = renderWithProviders(<RoutingCard />);
  const select = await screen.findByRole("combobox", { name: "Routing mode" });
  const choose = async (mode: string) => {
    await view.user.click(select);
    await view.user.click(await screen.findByRole("option", { name: mode }));
  };
  return { ...view, select, choose };
}

describe("RoutingModeRow", () => {
  beforeEach(() => {
    mockDb.settings.routingMode = "weighted";
  });

  it("shows the saved mode with its hint", async () => {
    mockDb.settings.routingMode = "priority";
    const { select } = await renderCard();
    expect(select).toHaveTextContent("Priority");
    expect(select).toHaveAccessibleDescription(/highest priority number/);
  });

  it("switches to Priority at once and sends only routingMode", async () => {
    const posts = capturePosts();
    const { select, choose } = await renderCard();
    expect(select).toHaveTextContent("Weighted");
    expect(select).toHaveAccessibleDescription(/rotate across the enabled accounts/);

    await choose("Priority");

    expect(select).toHaveTextContent("Priority");
    await expectAnnounced("Your settings were saved.");
    expect(posts).toEqual([{ routingMode: "priority" }]);
    expect(mockDb.settings.routingMode).toBe("priority");
    expect(select).toHaveAccessibleDescription(/highest priority number/);
    // The affinity switch under it is untouched.
    expect(mockDb.settings.sessionAffinity).toBe(true);
  });

  it("offers Reset first with its own hint and saves it", async () => {
    const posts = capturePosts();
    const { select, choose } = await renderCard();
    await choose("Reset first");
    expect(select).toHaveTextContent("Reset first");
    await expectAnnounced("Your settings were saved.");
    expect(posts).toEqual([{ routingMode: "reset_first" }]);
    expect(mockDb.settings.routingMode).toBe("reset_first");
    expect(select).toHaveAccessibleDescription(/credits reset soonest/);
  });

  it("offers Least busy with its own hint and saves it", async () => {
    const posts = capturePosts();
    const { select, choose } = await renderCard();
    await choose("Least busy");
    await expectAnnounced("Your settings were saved.");
    expect(posts).toEqual([{ routingMode: "least_busy" }]);
    expect(select).toHaveAccessibleDescription(/fewest requests running/);
  });

  it("shows a saved reset-first mode", async () => {
    mockDb.settings.routingMode = "reset_first";
    const { select } = await renderCard();
    expect(select).toHaveTextContent("Reset first");
  });

  it("puts the choice back when the save fails", async () => {
    mockServer.use(
      http.post(apiUrl("/settings"), () =>
        HttpResponse.json(
          {
            error: 'routingMode must be "weighted", "priority" or "reset_first"',
            code: "routing_mode_invalid",
          },
          { status: 400 },
        ),
      ),
    );
    const { select, choose } = await renderCard();

    await choose("Priority");

    // The reason only, under the row.
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /^Choose a routing mode: weighted, priority, reset first or least busy\.$/,
    );
    await waitFor(() => expect(select).toHaveTextContent("Weighted"));
    expect(mockDb.settings.routingMode).toBe("weighted");
  });

  it("sends the same pick again from Try again, with focus back on the choice", async () => {
    let fail = true;
    mockServer.use(
      // A moment's latency, as on a real network: the pick shows while it saves.
      http.post(apiUrl("/settings"), async () => {
        if (fail) return HttpResponse.json({ error: "store busy" }, { status: 500 });
        await delay(50);
        return undefined;
      }),
    );
    const posts = capturePosts();
    const { user, select, choose } = await renderCard();

    await choose("Priority");
    const notice = await screen.findByRole("alert");
    await waitFor(() => expect(select).toHaveTextContent("Weighted"));

    fail = false;
    await user.click(within(notice).getByRole("button", { name: "Try again" }));

    await expectAnnounced("Your settings were saved.");
    expect(select).toHaveTextContent("Priority");
    expect(select).toHaveFocus();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(posts).toEqual([{ routingMode: "priority" }, { routingMode: "priority" }]);
    expect(mockDb.settings.routingMode).toBe("priority");
  });

  it("drops a failure once the server's saved mode changes", async () => {
    mockServer.use(
      http.post(apiUrl("/settings"), () =>
        HttpResponse.json({ error: "store busy" }, { status: 500 }),
      ),
    );
    const { queryClient, select, choose } = await renderCard();

    await choose("Priority");
    await screen.findByRole("alert");
    // Another tab saved the same pick: Try again would do nothing, so the notice goes.
    queryClient.setQueryData<Settings>(queryKeys.settings.general(), (old) =>
      old ? { ...old, routingMode: "priority" } : old,
    );

    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(select).toHaveTextContent("Priority");
  });

  it("closes a failure with focus back on the choice", async () => {
    mockServer.use(
      http.post(apiUrl("/settings"), () =>
        HttpResponse.json({ error: "store busy" }, { status: 500 }),
      ),
    );
    const { user, select, choose } = await renderCard();

    await choose("Priority");
    const notice = await screen.findByRole("alert");
    await user.click(within(notice).getByRole("button", { name: "Close" }));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(select).toHaveFocus();
  });
});
