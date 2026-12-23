// Kept out of the lazy chart modules, or importing them pulls chart code into the page chunk.

export const SUCCEEDED_COLOR = "var(--chart-1)";
export const FAILED_COLOR = "var(--chart-negative)";
export const PREVIOUS_COLOR = "var(--chart-comparison)";
export const RETRIED_COLOR = "var(--warning)";
export const TRACK_COLOR = "var(--chart-scale-01)";

export const MODEL_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
] as const;
export const OTHER_MODEL_COLOR = "var(--chart-other)";
