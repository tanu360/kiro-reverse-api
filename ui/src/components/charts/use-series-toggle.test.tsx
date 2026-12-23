import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useSeriesToggle } from "./use-series-toggle";

function setup(keys: string[]) {
  const view = renderHook(({ drawn }) => useSeriesToggle(drawn), { initialProps: { drawn: keys } });
  return {
    hidden: (all = keys) => all.filter((key) => view.result.current.isHidden(key)),
    toggle: (key: string) => act(() => view.result.current.toggle(key)),
    draw: (drawn: string[]) => view.rerender({ drawn }),
  };
}

describe("useSeriesToggle", () => {
  it("hides and shows one series", () => {
    const series = setup(["a", "b", "c"]);
    expect(series.hidden()).toEqual([]);
    series.toggle("b");
    expect(series.hidden()).toEqual(["b"]);
    series.toggle("b");
    expect(series.hidden()).toEqual([]);
  });

  it("shows every series again instead of hiding the last one", () => {
    const series = setup(["a", "b"]);
    series.toggle("a");
    series.toggle("b");
    expect(series.hidden()).toEqual([]);
  });

  it("never opens another range with nothing shown, and remembers a series that is not drawn", () => {
    const series = setup(["a", "b", "previous"]);
    series.toggle("a");
    series.toggle("b");
    expect(series.hidden()).toEqual(["a", "b"]);
    // The next range has no previous hour: only hidden series would be left.
    series.draw(["a", "b"]);
    expect(series.hidden(["a", "b"])).toEqual([]);
    series.toggle("a");
    expect(series.hidden(["a", "b"])).toEqual(["a"]);
    series.draw(["a", "b", "previous"]);
    expect(series.hidden()).toEqual(["a"]);
    series.toggle("previous");
    series.draw(["a", "b"]);
    series.draw(["a", "b", "previous"]);
    expect(series.hidden()).toEqual(["a", "previous"]);
  });
});
