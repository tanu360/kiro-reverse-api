import type { HttpHandler } from "msw";
import { coreHandlers } from "./core-handlers";
import { updateHandlers } from "./update";

const featureModules = import.meta.glob<{ handlers?: HttpHandler[] }>("/src/features/*/mocks.ts", {
  eager: true,
});

export const allHandlers: HttpHandler[] = [
  ...coreHandlers,
  ...updateHandlers,
  ...Object.values(featureModules).flatMap((module) => module.handlers ?? []),
];
