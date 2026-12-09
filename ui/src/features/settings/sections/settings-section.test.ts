import { afterEach, describe, expect, it } from "vitest";
import { focusRowControl } from "./settings-section";

function row(html: string): HTMLElement {
  const element = document.createElement("div");
  element.innerHTML = html;
  document.body.append(element);
  return element;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("focusRowControl", () => {
  it("focuses the row's switch before its other controls", () => {
    const element = row('<input /><button role="switch">On</button>');
    focusRowControl(element);
    expect(document.activeElement?.getAttribute("role")).toBe("switch");
  });

  it("passes over a control that is off", () => {
    const element = row("<input disabled /><button>Test</button>");
    focusRowControl(element);
    expect(document.activeElement?.textContent).toBe("Test");
  });

  it("never takes the Learn more button for the row's control", () => {
    const element = row(
      '<p>Hint <button data-slot="info-hint">Learn more</button></p><button>Turn on</button>',
    );
    focusRowControl(element);
    expect(document.activeElement?.textContent).toBe("Turn on");
  });
});
