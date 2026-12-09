import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DateTicker } from "./date-ticker";

describe("DateTicker", () => {
  it("renders both tokens for two-part English labels", () => {
    const { container } = render(
      <DateTicker currentIndex={1} labels={["Dec 8", "Dec 9"]} visible />,
    );
    const items = [...container.querySelectorAll("[data-ticker-item]")].map(
      (node) => node.textContent,
    );
    expect(items).toContain("Dec");
    expect(items).toContain("8");
    expect(items).toContain("9");
  });

  it("renders full multi-word localized dates without truncation", () => {
    const pt = render(<DateTicker currentIndex={0} labels={["9 de dez.", "10 de dez."]} visible />);
    expect(pt.container.textContent).toBe("9 de dez.");

    const vi = render(<DateTicker currentIndex={1} labels={["9 thg 12", "10 thg 12"]} visible />);
    expect(vi.container.textContent).toBe("10 thg 12");
  });

  it("renders single-token CJK dates in compact mode without an empty stack", () => {
    const { container } = render(
      <DateTicker currentIndex={0} labels={["12月9日", "12月10日"]} visible />,
    );
    const items = container.querySelectorAll("[data-ticker-item]");
    expect(items).toHaveLength(1);
    expect(items[0]?.textContent).toBe("12月9日");
  });
});
