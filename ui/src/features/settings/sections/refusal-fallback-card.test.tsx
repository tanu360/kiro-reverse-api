import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { mockDb } from "@/lib/mocks/db";
import { apiUrl } from "@/lib/mocks/http";
import { mockServer } from "@/lib/mocks/node";
import { renderWithProviders } from "@/test/render";
import { RefusalFallbackCard } from "./refusal-fallback-card";

const ROW = { name: "Fallback model" };

async function renderCard(refusalFallbackModel: string) {
  mockDb.settings = { ...mockDb.settings, refusalFallbackModel };
  mockServer.use(
    http.get(apiUrl("/models"), () =>
      HttpResponse.json({ models: ["claude-opus-4.8", "claude-sonnet-4.5"] }),
    ),
  );
  const result = renderWithProviders(<RefusalFallbackCard />);
  return { ...result, select: await screen.findByRole("combobox", ROW) };
}

describe("RefusalFallbackCard", () => {
  it("is off by default, saves the picked model at once and turns off again", async () => {
    const { select, user } = await renderCard("");
    expect(select).toHaveTextContent("Off");

    await user.click(select);
    await user.click(await screen.findByRole("option", { name: "claude-opus-4.8" }));
    await waitFor(() => {
      expect(mockDb.settings.refusalFallbackModel).toBe("claude-opus-4.8");
    });
    expect(select).toHaveTextContent("claude-opus-4.8");

    await user.click(select);
    await user.click(await screen.findByRole("option", { name: /^Off/ }));
    await waitFor(() => {
      expect(mockDb.settings.refusalFallbackModel).toBe("");
    });
  });

  it("keeps a saved model listed after every account dropped it", async () => {
    const { select, user } = await renderCard("retired-model");
    expect(select).toHaveTextContent("retired-model");

    await user.click(select);
    const list = await screen.findByRole("listbox");
    await within(list).findByRole("option", { name: "claude-sonnet-4.5" });
    expect(within(list).getByRole("option", { name: "retired-model" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
});
