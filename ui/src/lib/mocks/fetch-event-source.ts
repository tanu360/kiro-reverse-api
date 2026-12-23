import type { EventSourceLike } from "@/lib/events/admin-events";

// Plain HTTP on an IP has no service worker, and MSW cannot intercept native EventSource.
const BLANK_LINE = /\r?\n\r?\n/;

type Listener = (event: MessageEvent) => void;

export class FetchEventSource implements EventSourceLike {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;

  readonly url: string;
  readyState = FetchEventSource.CONNECTING;
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  private readonly listeners = new Map<string, Listener[]>();
  private readonly controller = new AbortController();

  constructor(url: string | URL) {
    this.url = String(url);
    void this.run();
  }

  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  close(): void {
    this.readyState = FetchEventSource.CLOSED;
    this.controller.abort();
  }

  private async run(): Promise<void> {
    try {
      const response = await fetch(this.url, {
        cache: "no-store",
        headers: { accept: "text/event-stream" },
        signal: this.controller.signal,
      });
      if (!response.ok || !response.body)
        throw new Error(`events: HTTP ${String(response.status)}`);
      this.readyState = FetchEventSource.OPEN;
      this.onopen?.(new Event("open"));
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        for (let gap = BLANK_LINE.exec(buffer); gap; gap = BLANK_LINE.exec(buffer)) {
          this.dispatchBlock(buffer.slice(0, gap.index));
          buffer = buffer.slice(gap.index + gap[0].length);
        }
      }
      throw new Error("events: stream ended");
    } catch {
      if (this.readyState === FetchEventSource.CLOSED) return;
      this.readyState = FetchEventSource.CLOSED;
      this.onerror?.(new Event("error"));
    }
  }

  private dispatchBlock(block: string): void {
    let type = "message";
    const data: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (!line || line.startsWith(":")) continue;
      const colon = line.indexOf(":");
      const field = colon < 0 ? line : line.slice(0, colon);
      let value = colon < 0 ? "" : line.slice(colon + 1);
      if (value.startsWith(" ")) value = value.slice(1);
      if (field === "event") type = value;
      else if (field === "data") data.push(value);
    }
    if (data.length === 0) return;
    const event = new MessageEvent(type, { data: data.join("\n"), origin: location.origin });
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}
