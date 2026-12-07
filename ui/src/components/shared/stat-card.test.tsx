import { describe, expect, it } from "vitest";
import { formatDelta } from "./stat-card";

describe("formatDelta", () => {
  it("formats fractions as signed percentages", () => {
    expect(formatDelta(0.125)).toBe("+12.5%");
    expect(formatDelta(-0.2)).toBe("\u221220%");
    expect(formatDelta(0)).toBe("0%");
    expect(formatDelta(0.3333)).toBe("+33.3%");
  });
});
