import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ChatApi } from "@/lib/api/types";
import { mockDb } from "@/lib/mocks/db";
import { apiUrl } from "@/lib/mocks/http";
import { mockServer } from "@/lib/mocks/node";
import { renderWithProviders } from "@/test/render";
import { SECTION_ID } from "./sections";
import { UpstreamCard } from "./upstream-card";

let posts: Array<Promise<unknown>> = [];

function onRequestStart({ request }: { request: Request }): void {
  if (request.method === "POST" && new URL(request.url).pathname.endsWith("/upstream")) {
    posts.push(request.clone().json());
  }
}

beforeEach(() => {
  posts = [];
  mockServer.events.on("request:start", onRequestStart);
});

afterEach(() => {
  mockServer.events.removeListener("request:start", onRequestStart);
});

/** A line read out by the app's live region (announce()), not a visible notice. */
async function expectAnnounced(text: string): Promise<void> {
  const line = await screen.findByText(text);
  expect(line.closest('[data-slot="live-announcer"]')).not.toBeNull();
}

async function renderCard() {
  const result = renderWithProviders(<UpstreamCard />);
  await screen.findByRole("combobox", { name: "API domain" });
  const card = document.getElementById(SECTION_ID.upstream);
  if (!card) throw new Error("upstream card not rendered");
  return { ...result, card };
}

describe("UpstreamCard", () => {
  it("shows Kiro and Automatic by default", async () => {
    const { card } = await renderCard();
    expect(within(card).getByRole("combobox", { name: "API domain" })).toHaveTextContent(
      "Kiro (kiro.dev)",
    );
    expect(within(card).getByRole("combobox", { name: "API region" })).toHaveTextContent(
      "Automatic",
    );
    expect(within(card).getByLabelText("Sign-in region")).toHaveValue("");
    expect(within(card).getByText("runtime.<region>.kiro.dev")).toBeInTheDocument();
  });

  it("sends amazonaws with eu-central-1 and an empty auth region", async () => {
    const { user, card } = await renderCard();

    await user.click(within(card).getByRole("combobox", { name: "API domain" }));
    await user.click(await screen.findByRole("option", { name: "AWS (amazonaws.com)" }));
    await user.click(within(card).getByRole("combobox", { name: "API region" }));
    await user.click(await screen.findByRole("option", { name: "eu-central-1" }));
    expect(within(card).getByText("q.eu-central-1.amazonaws.com")).toBeInTheDocument();

    await user.click(within(card).getByRole("button", { name: "Save" }));

    await expectAnnounced("Your settings were saved.");
    expect(await Promise.all(posts)).toEqual([
      { apiDomain: "amazonaws", apiRegion: "eu-central-1", authRegion: "" },
    ]);
    expect(mockDb.upstream).toEqual({
      apiDomain: "amazonaws",
      apiRegion: "eu-central-1",
      authRegion: "",
    });
  });

  it("sends a typed sign-in region lowercased", async () => {
    const { user, card } = await renderCard();

    await user.type(within(card).getByLabelText("Sign-in region"), " EU-West-1 ");
    await user.click(within(card).getByRole("button", { name: "Save" }));

    await expectAnnounced("Your settings were saved.");
    expect(await Promise.all(posts)).toEqual([
      { apiDomain: "kiro", apiRegion: "", authRegion: "eu-west-1" },
    ]);
  });

  it("rejects a malformed sign-in region without a request", async () => {
    const { user, card } = await renderCard();
    const input = within(card).getByLabelText("Sign-in region");

    await user.type(input, "evil.example/x");
    await user.click(within(card).getByRole("button", { name: "Save" }));

    expect(
      await within(card).findByText("Enter an AWS region code, such as us-east-1."),
    ).toBeInTheDocument();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(posts).toHaveLength(0);

    // Typing again clears the error.
    await user.type(input, "1");
    await waitFor(() =>
      expect(
        within(card).queryByText("Enter an AWS region code, such as us-east-1."),
      ).not.toBeInTheDocument(),
    );
  });

  it("shows the server error for an invalid domain", async () => {
    mockServer.use(
      http.post(apiUrl("/upstream"), () =>
        HttpResponse.json(
          { error: "Invalid apiDomain, must be: amazonaws or kiro", code: "invalid_api_domain" },
          { status: 400 },
        ),
      ),
    );
    const { user, card } = await renderCard();

    await user.click(within(card).getByRole("combobox", { name: "API domain" }));
    await user.click(await screen.findByRole("option", { name: "AWS (amazonaws.com)" }));
    await user.click(within(card).getByRole("button", { name: "Save" }));

    // The reason only, in the card over Save; the draft stays.
    expect(await within(card).findByRole("alert")).toHaveTextContent(
      /^Choose an API domain: amazonaws or kiro\.$/,
    );
    expect(within(card).getByText("Unsaved changes")).toBeInTheDocument();
    expect(mockDb.upstream.apiDomain).toBe("kiro");
  });

  it("sends the draft again from Try again, then Save reads Saved", async () => {
    let fail = true;
    mockServer.use(
      http.post(apiUrl("/upstream"), () =>
        fail ? HttpResponse.json({ error: "store busy" }, { status: 500 }) : undefined,
      ),
    );
    const { user, card } = await renderCard();

    await user.type(within(card).getByLabelText("Sign-in region"), "eu-west-1");
    await user.click(within(card).getByRole("button", { name: "Save" }));
    const notice = await within(card).findByRole("alert");

    fail = false;
    await user.click(within(notice).getByRole("button", { name: "Try again" }));

    await expectAnnounced("Your settings were saved.");
    expect(within(card).queryByRole("alert")).not.toBeInTheDocument();
    const save = within(card).getByRole("button", { name: "Saved" });
    expect(save).toHaveFocus();
    expect(mockDb.upstream.authRegion).toBe("eu-west-1");
    // Back to Save after a moment.
    expect(
      await within(card).findByRole("button", { name: "Save" }, { timeout: 3000 }),
    ).toBeInTheDocument();
  });

  it("forgets a failed save once the draft is undone", async () => {
    mockServer.use(
      http.post(apiUrl("/upstream"), () =>
        HttpResponse.json({ error: "store busy" }, { status: 500 }),
      ),
    );
    const { user, card } = await renderCard();
    const region = within(card).getByLabelText("Sign-in region");

    await user.type(region, "eu-west-1");
    await user.click(within(card).getByRole("button", { name: "Save" }));
    await within(card).findByRole("alert");
    await user.clear(region);
    expect(within(card).queryByRole("alert")).not.toBeInTheDocument();

    // A new edit is a new draft: the old reason does not come back with it.
    await user.type(region, "eu-west-2");
    expect(within(card).getByText("Unsaved changes")).toBeInTheDocument();
    expect(within(card).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("closes a failed save with focus on Save and the draft kept", async () => {
    mockServer.use(
      http.post(apiUrl("/upstream"), () =>
        HttpResponse.json({ error: "store busy" }, { status: 500 }),
      ),
    );
    const { user, card } = await renderCard();

    await user.type(within(card).getByLabelText("Sign-in region"), "eu-west-1");
    await user.click(within(card).getByRole("button", { name: "Save" }));
    const notice = await within(card).findByRole("alert");
    await user.click(within(notice).getByRole("button", { name: "Close" }));

    expect(within(card).queryByRole("alert")).not.toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Save" })).toHaveFocus();
    expect(within(card).getByLabelText("Sign-in region")).toHaveValue("eu-west-1");
  });
});

describe("UpstreamCard and the chat API", () => {
  async function renderWith(chatApi: ChatApi) {
    mockDb.endpoint = { ...mockDb.endpoint, chatApi };
    mockDb.upstream = { apiDomain: "amazonaws", authRegion: "", apiRegion: "eu-central-1" };
    const { card } = await renderCard();
    return card;
  }

  it("names the Kiro IDE endpoint while chat can still use it", async () => {
    const card = await renderWith("auto");
    expect(
      await within(card).findByText(/The Kiro IDE endpoint and web search go to/),
    ).toBeInTheDocument();
  });

  it("leaves chat out of the domain while every account uses CreateResponse", async () => {
    const card = await renderWith("responses");
    const line = await within(card).findByText(/^Web search goes to/);
    expect(line).toHaveTextContent(
      "Web search goes to q.eu-central-1.amazonaws.com. Chat goes to Kiro's newer chat API (CreateResponse) on kiro.dev, whatever this setting says.",
    );
    expect(within(card).queryByText(/Kiro IDE endpoint/)).not.toBeInTheDocument();
  });
});
