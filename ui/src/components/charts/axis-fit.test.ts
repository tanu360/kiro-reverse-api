import { describe, expect, it } from "vitest";
import { dateLabelCount, rightAxisMargin } from "./axis-fit";

describe("rightAxisMargin", () => {
  it("keeps the chart's margin below 1,000 and for short compact labels", () => {
    expect(rightAxisMargin(0, 36, "en")).toBe(36);
    expect(rightAxisMargin(790, 36, "pt-BR")).toBe(36);
    expect(rightAxisMargin(967, 36, "pt-BR")).toBeGreaterThan(36);
    expect(rightAxisMargin(1000, 36, "en")).toBeGreaterThan(36);
  });

  it("widens for the decimals of a small fraction", () => {
    expect(rightAxisMargin(0.0083, 36, "en")).toBeGreaterThan(36);
    expect(rightAxisMargin(0.0083, 36, "pt-BR")).toBeGreaterThan(36);
    expect(rightAxisMargin(0.8, 36, "en")).toBe(36);
  });

  it("widens for languages that spell compact numbers longer", () => {
    expect(rightAxisMargin(1000, 36, "pt-BR")).toBeGreaterThan(rightAxisMargin(1000, 36, "en"));
  });
});

describe("dateLabelCount", () => {
  it("prints two labels on a phone when a date runs long", () => {
    expect(dateLabelCount(["Sep 29", "Oct 15"])).toEqual({ base: 3, sm: 4, md: 6 });
    expect(dateLabelCount(["29 de set.", "15 de out."])).toEqual({ base: 2, sm: 4, md: 6 });
  });
});
