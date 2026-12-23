import { afterEach, beforeEach } from "vitest";
import { mockServer } from "@/lib/mocks/node";

interface RecordedRequest {
  method: string;
  path: string;
  body: unknown;
}

async function record(request: Request): Promise<RecordedRequest> {
  const path = new URL(request.url).pathname.replace(/^\/admin\/api/, "");
  const text = await request.clone().text();
  return { method: request.method, path, body: text ? (JSON.parse(text) as unknown) : null };
}

export function trackWrites(): (path?: string) => Promise<RecordedRequest[]> {
  let recorded: Promise<RecordedRequest>[] = [];
  const onRequestStart = ({ request }: { request: Request }) => {
    recorded.push(record(request));
  };
  beforeEach(() => {
    recorded = [];
    mockServer.events.on("request:start", onRequestStart);
  });
  afterEach(() => {
    mockServer.events.removeListener("request:start", onRequestStart);
  });
  return async (path) => {
    const all = await Promise.all(recorded);
    return all.filter((r) => r.method !== "GET" && (path === undefined || r.path === path));
  };
}
