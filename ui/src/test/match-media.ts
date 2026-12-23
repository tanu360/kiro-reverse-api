import { vi } from "vitest";
import { noop } from "@/lib/utils";

export function mediaQueryList(media: string, matches: boolean): MediaQueryList {
  const list: Partial<MediaQueryList> = {
    matches,
    media,
    onchange: null,
    addEventListener: noop,
    removeEventListener: noop,
    dispatchEvent: () => false,
  };
  return list as MediaQueryList;
}

export function mockMatchMedia(matches: (query: string) => boolean) {
  return vi
    .spyOn(window, "matchMedia")
    .mockImplementation((query) => mediaQueryList(query, matches(query)));
}

export function mockViewportWidth(width: number) {
  return mockMatchMedia((query) => {
    const max = /max-width:\s*(\d+)px/.exec(query);
    const min = /min-width:\s*(\d+)px/.exec(query);
    return (
      !query.includes("pointer") &&
      (!max || width <= Number(max[1])) &&
      (!min || width >= Number(min[1]))
    );
  });
}
