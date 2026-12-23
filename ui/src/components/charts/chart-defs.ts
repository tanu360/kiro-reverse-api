import type { ReactElement } from "react";
import { chartChildName } from "./child-name";

const VISX_PATTERN_COMPONENT_NAMES = new Set([
  "Lines",
  "Circles",
  "Waves",
  "Hexagons",
  "Path",
  "Pattern",
]);

export function isPatternDefComponent(child: ReactElement): boolean {
  const name = chartChildName(child);
  return name.includes("Pattern") || VISX_PATTERN_COMPONENT_NAMES.has(name);
}

export function isGradientDefComponent(child: ReactElement): boolean {
  const name = chartChildName(child);
  return name.includes("Gradient") || name === "LinearGradient" || name === "RadialGradient";
}
