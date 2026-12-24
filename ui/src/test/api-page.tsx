import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { ApiPage } from "@/features/api/api-page";
import type { SettingsPatch } from "@/lib/api/types";
import { copyText } from "@/lib/clipboard";
import { mockDb } from "@/lib/mocks/db";
import { apiUrl } from "@/lib/mocks/http";
import { mockServer } from "@/lib/mocks/node";
import { noop } from "@/lib/utils";
import { renderWithProviders } from "@/test/render";

export const copyTextMock = vi.mocked(copyText);

interface LoggedRequest {
  method: string;
  path: string;
  body: unknown;
}

export const requests: LoggedRequest[] = [];

export const settingsPosts: SettingsPatch[] = [];

function useSettingsHandlers(): void {
  mockServer.use(
    http.get(apiUrl("/settings"), () => HttpResponse.json(mockDb.settings)),
    http.post(apiUrl("/settings"), async ({ request }) => {
      const patch = (await request.json()) as SettingsPatch;
      settingsPosts.push(patch);
      Object.assign(mockDb.settings, patch);
      return HttpResponse.json({ success: true });
    }),
  );
}

export function sent(method: string, path: string): LoggedRequest[] {
  return requests.filter((r) => r.method === method && r.path === `/admin/api${path}`);
}

export function keysTable(): HTMLElement {
  return screen.getByRole("table", { name: "API keys" });
}

export function row(name: string): HTMLElement {
  const cell = within(keysTable()).getByText(name);
  const tr = cell.closest("tr");
  if (!tr) throw new Error(`no row for ${name}`);
  return tr;
}

export async function renderPage() {
  const result = renderWithProviders(<ApiPage />);
  await screen.findAllByText("team-a");
  return result;
}

type User = Awaited<ReturnType<typeof renderPage>>["user"];

export function gate(): { wait: () => Promise<void>; release: () => void } {
  let release: () => void = noop;
  const opened = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    wait: () => opened,
    release: () => {
      release();
    },
  };
}

export async function actionError(): Promise<HTMLElement> {
  return waitFor(() => {
    const notice = document.querySelector<HTMLElement>('[data-slot="action-error"]');
    if (!notice) throw new Error("no failure notice");
    return notice;
  });
}

export function noActionError(): void {
  expect(document.querySelector('[data-slot="action-error"]')).toBeNull();
}

export async function expectAnnounced(text: string): Promise<void> {
  const line = await screen.findByText(text);
  expect(line.closest('[data-slot="live-announcer"]')).not.toBeNull();
}

export function scopeRadio(dialog: HTMLElement, group: string, name: string): HTMLElement {
  return within(within(dialog).getByRole("radiogroup", { name: group })).getByRole("radio", {
    name,
  });
}

export async function toAccessStep(user: User, dialog: HTMLElement): Promise<void> {
  await user.click(within(dialog).getByRole("button", { name: "Next" }));
  expect(within(dialog).getByText("Step 2 of 2 · Access")).toBeInTheDocument();
}

export function setUpApiPage(): void {
  beforeEach(() => {
    requests.length = 0;
    settingsPosts.length = 0;
    copyTextMock.mockReset();
    copyTextMock.mockResolvedValue(true);
    useSettingsHandlers();
    mockServer.events.on("request:start", async ({ request }) => {
      const body = request.method === "GET" ? null : await request.clone().text();
      requests.push({
        method: request.method,
        path: new URL(request.url).pathname,
        body: body ? JSON.parse(body) : null,
      });
    });
  });

  afterEach(() => {
    mockServer.events.removeAllListeners();
  });
}
