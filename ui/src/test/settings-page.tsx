import { screen } from "@testing-library/react";
import { expect } from "vitest";
import type { SettingsPageId } from "@/features/settings/sections/sections";
import { SettingsPage } from "@/features/settings/settings-page";
import { renderWithProviders } from "@/test/render";

export function section(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`section ${id} not rendered`);
  return element;
}

export async function expectAnnounced(text: string): Promise<void> {
  const line = await screen.findByText(text);
  expect(line.closest('[data-slot="live-announcer"]')).not.toBeNull();
}

export async function renderPage(page: SettingsPageId = "requests") {
  const result = renderWithProviders(<SettingsPage page={page} />);
  if (page === "requests") {
    await screen.findByRole("switch", { name: "Allow overage" });
    await screen.findByRole("button", { name: "Mapping 1 actions" });
    await screen.findByLabelText("Trigger suffix");
  } else if (page === "server") {
    await screen.findByText("Preferred endpoint");
    await screen.findByText("127.0.0.1:1080");
  } else {
    await screen.findByRole("button", { name: "Change password" });
    await screen.findByRole("button", { name: "Add rule" });
    await screen.findByRole("button", { name: "Reset statistics" });
  }
  return result;
}
