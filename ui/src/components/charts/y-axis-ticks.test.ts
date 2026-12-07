import { describe, expect, it } from "vitest";
import { tickLabels } from "./y-axis-ticks";

describe("tickLabels", () => {
  it("keeps the decimals a small step needs, so no two ticks read the same", () => {
    // A key's credits per hour: a few requests at about 0.005 each.
    expect(tickLabels([0, 0.002, 0.004, 0.006, 0.008], true)).toEqual([
      "0",
      "0.002",
      "0.004",
      "0.006",
      "0.008",
    ]);
    expect(tickLabels([0, 0.005, 0.01, 0.015, 0.02], true)).toEqual([
      "0",
      "0.005",
      "0.01",
      "0.015",
      "0.02",
    ]);
  });

  it("keeps two decimals at most for larger steps, and compacts thousands", () => {
    expect(tickLabels([0, 0.25, 0.5, 0.75, 1], true)).toEqual(["0", "0.25", "0.5", "0.75", "1"]);
    expect(tickLabels([0, 500, 1000, 1500], true)).toEqual(["0", "500", "1K", "1.5K"]);
    expect(tickLabels([0, 500, 1000], false)).toEqual(["0", "500", "1,000"]);
  });

  it("uses the caller's formatter", () => {
    expect(tickLabels([0, 1], true, (value) => `${value} x`)).toEqual(["0 x", "1 x"]);
  });
});
