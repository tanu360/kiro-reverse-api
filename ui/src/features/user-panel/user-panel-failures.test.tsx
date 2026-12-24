import { act, screen, waitFor, within } from "@testing-library/react";
import { delay, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { getUserToken, setUserToken, USER_TOKEN_KEY } from "@/lib/auth/user-session";
import { jsonError } from "@/lib/mocks/http";
import { queryClient } from "@/lib/query-client";
import { nonEmpty } from "@/lib/utils";
import { closestTo } from "@/test/dom";
import { renderApp } from "@/test/render";
import {
  breakdownBody,
  keyBody,
  region,
  renderPanel,
  requestsBody,
  row,
  serve,
  setUpUserPanelEdge,
  TOKEN,
  tableRows,
  usageBody,
} from "@/test/user-panel-edge";

setUpUserPanelEdge();

describe("one request failing", () => {
  const BUSY = "Too many usage requests for this key. Wait a minute and try again.";
  const busy = () =>
    jsonError(429, "Too many usage requests; try again in a minute", { code: "user_usage_busy" });

  const cases = [
    ["key", "Could not load your API key"],
    ["usage", "Could not load key usage"],
    ["breakdown", "Could not load the breakdown"],
    ["requests", "Could not load requests"],
  ] as const;

  it.each(cases)(
    "shows %s failing with 500 in its own card, with a Try again that works",
    async (route, title) => {
      let fail = true;
      const healthy = {
        key: keyBody(),
        usage: usageBody(),
        breakdown: breakdownBody(),
        requests: requestsBody([row()]),
      }[route];
      serve({
        [route]: () =>
          fail
            ? jsonError(500, "Internal error", { code: "internal_error" })
            : HttpResponse.json(healthy),
      });
      setUserToken(TOKEN, false);
      const { user } = await renderApp("/user", { authed: false });
      const alert = closestTo(await screen.findByText(title), "[role=alert]");
      expect(alert).not.toBeNull();
      if (route === "key") {
        expect(screen.getByRole("heading", { level: 1, name: "API key" })).toBeInTheDocument();
        expect(document.querySelector("[aria-busy=true]")).toBeNull();
      } else {
        expect(await screen.findByRole("heading", { level: 1, name: "edge" })).toBeInTheDocument();
      }
      if (route === "usage") {
        expect(within(region("Usage")).getAllByText("Not loaded")).toHaveLength(4);
      }
      fail = false;
      await user.click(within(alert).getByRole("button", { name: "Try again" }));
      await waitFor(() => {
        expect(screen.queryByText(title)).not.toBeInTheDocument();
      });
    },
  );

  const busyCases = [
    ["usage", "Could not load key usage"],
    ["breakdown", "Could not load the breakdown"],
  ] as const;

  it.each(busyCases)(
    "shows %s answering 429 user_usage_busy with the translated reason",
    async (route, title) => {
      let fail = true;
      const healthy = { usage: usageBody(), breakdown: breakdownBody() }[route];
      serve({ [route]: () => (fail ? busy() : HttpResponse.json(healthy)) });
      const { user } = await renderPanel();
      const alert = closestTo(await screen.findByText(title), "[role=alert]");
      expect(within(alert).getByText(BUSY)).toBeInTheDocument();
      fail = false;
      await user.click(within(alert).getByRole("button", { name: "Try again" }));
      await waitFor(() => {
        expect(screen.queryByText(title)).not.toBeInTheDocument();
      });
    },
  );

  it.each(cases)("says %s could not reach the proxy on a network error", async (route, title) => {
    serve({ [route]: () => HttpResponse.error() });
    setUserToken(TOKEN, false);
    await renderApp("/user", { authed: false });
    const alert = closestTo(await screen.findByText(title), "[role=alert]");
    expect(within(alert).getByText("Could not connect to the proxy.")).toBeInTheDocument();
  });

  it("keeps the heading's place while the key loads slowly", async () => {
    serve({
      key: async () => {
        await delay(150);
        return HttpResponse.json(keyBody());
      },
    });
    setUserToken(TOKEN, false);
    await renderApp("/user", { authed: false });
    const busyHeader = document.querySelector("[aria-busy=true]");
    expect(busyHeader).not.toBeNull();
    expect(within(region("Usage")).getAllByText(/^(Requests|Failed|Credits|Tokens)$/)).toHaveLength(
      4,
    );
    expect(within(region("Key details")).getAllByRole("term")).toHaveLength(5);
    await screen.findByRole("heading", { level: 1, name: "edge" });
  });

  it.each(["key", "usage", "breakdown", "requests"] as const)(
    "signs out once, and the sign-in page says why, when %s alone answers 401",
    async (route) => {
      serve({
        [route]: () => jsonError(401, "Unauthorized", { code: "user_session_expired" }),
      });
      setUserToken(TOKEN, false);
      const { router } = await renderApp("/user", { authed: false });
      await waitFor(() => {
        expect(router.state.location.pathname).toBe("/user/login");
      });
      expect(getUserToken()).toBeNull();
      expect(
        await screen.findByRole("heading", { level: 1, name: "Check your API key" }),
      ).toBeVisible();
      expect(screen.getAllByText("Your session expired. Sign in again.")).toHaveLength(1);
    },
  );
});

describe("the session in another tab", () => {
  function storageEvent(oldValue: string | null, newValue: string | null): void {
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: USER_TOKEN_KEY,
        oldValue,
        newValue,
        storageArea: localStorage,
      }),
    );
  }

  it("goes to the sign-in page, without the expiry notice, when another tab signs out", async () => {
    serve();
    setUserToken(TOKEN, true);
    const { router } = await renderApp("/user", { authed: false });
    await screen.findByRole("heading", { level: 1, name: "edge" });
    localStorage.removeItem(USER_TOKEN_KEY);
    act(() => {
      storageEvent(TOKEN, null);
    });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/user/login");
    });
    await screen.findByRole("heading", { level: 1, name: "Check your API key" });
    expect(screen.queryByText("Your session expired. Sign in again.")).toBeNull();
  });

  it("loads the other key when another tab signs in with it", async () => {
    const tokens = serve();
    setUserToken(TOKEN, true);
    await renderApp("/user", { authed: false, queryClient });
    await screen.findByRole("heading", { level: 1, name: "edge" });
    const other = "o".repeat(64);
    localStorage.setItem(USER_TOKEN_KEY, other);
    act(() => {
      storageEvent(TOKEN, other);
    });
    await waitFor(() => {
      expect(tokens).toContain(other);
    });
  });

  it("ignores another tab's change while this tab keeps its own session-only token", async () => {
    const tokens = serve();
    setUserToken(TOKEN, false);
    const { router } = await renderApp("/user", { authed: false });
    await screen.findByRole("heading", { level: 1, name: "edge" });
    const before = tokens.length;
    localStorage.setItem(USER_TOKEN_KEY, "o".repeat(64));
    act(() => {
      storageEvent(null, "o".repeat(64));
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(tokens.slice(before)).not.toContain("o".repeat(64));
    expect(router.state.location.pathname).toBe("/user");
  });
});

function accessibleName(element: Element | null): string {
  return nonEmpty(element?.getAttribute("aria-label")) ?? element?.textContent.trim() ?? "";
}

describe("keyboard and screen readers", () => {
  it("names every button, icon-only ones included", async () => {
    serve({ requests: requestsBody([row()]) });
    await renderPanel();
    await tableRows();
    for (const button of screen.getAllByRole("button")) {
      expect(button).toHaveAccessibleName(/\S/);
    }
  });

  it("starts the tab order at the skip link, then the header, then Refresh", async () => {
    serve();
    const { user } = await renderPanel();
    await user.tab();
    expect(screen.getByRole("link", { name: "Skip to content" })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("link", { name: "Kiro Proxy" })).toHaveFocus();
    const order: string[] = [];
    for (let step = 0; step < 4; step += 1) {
      await user.tab();
      order.push(accessibleName(document.activeElement));
    }
    expect(order.slice(-2)).toEqual(["Sign out", "Refresh"]);
  });

  it("changes the range with the arrow keys and the status filter from the keyboard", async () => {
    const ranges: string[] = [];
    const statuses: string[] = [];
    serve({
      usage: (request) => {
        ranges.push(new URL(request.url).searchParams.get("range") ?? "");
        return HttpResponse.json(usageBody());
      },
      requests: (request) => {
        statuses.push(new URL(request.url).searchParams.get("status") ?? "");
        return HttpResponse.json(requestsBody([row()]));
      },
    });
    const { user } = await renderPanel();
    await tableRows();
    const range = screen.getByRole("radiogroup", { name: "Time range" });
    within(range).getByRole("radio", { name: "24h" }).focus();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => {
      expect(ranges.at(-1)).toBe("7d");
    });
    expect(within(range).getByRole("radio", { name: "7d" })).toBeChecked();

    screen.getByRole("tab", { name: "All" }).focus();
    await user.keyboard("{ArrowRight}{Enter}");
    await waitFor(() => {
      expect(statuses.at(-1)).toBe("success");
    });
    expect(screen.getByRole("tab", { name: "Succeeded" })).toHaveAttribute("aria-selected", "true");
  });
});
