import type React from "react";

const FOCUSABLE =
  'a[href], area[href], button, input, select, textarea, iframe, summary, [tabindex], [contenteditable="true"]';

function isTabbable(element: HTMLElement): boolean {
  if (element.tabIndex < 0) return false;
  if (element.hasAttribute("data-base-ui-focus-guard")) return false;
  if ((element as HTMLButtonElement).disabled) return false;
  if (element instanceof HTMLInputElement && element.type === "hidden") return false;
  if (element.closest("[inert], [hidden]")) return false;
  // jsdom has no checkVisibility.
  if (
    typeof element.checkVisibility === "function" &&
    !element.checkVisibility({ visibilityProperty: true })
  ) {
    return false;
  }
  return true;
}

function tabbableElements(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(isTabbable);
}

// Base UI's focus guards act next frame, so a fast Tab can escape; wrap synchronously.
export function wrapTabFocus(event: React.KeyboardEvent<HTMLElement>): void {
  if (event.key !== "Tab" || event.defaultPrevented) return;
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const popup = event.currentTarget;
  if (!popup.contains(event.target as Node)) return;
  const items = tabbableElements(popup);
  const first = items[0];
  const last = items[items.length - 1];
  if (!first || !last) return;
  const active = popup.ownerDocument.activeElement;
  if (event.shiftKey) {
    if (active === first || active === popup) {
      event.preventDefault();
      last.focus();
    }
    return;
  }
  if (active === last) {
    event.preventDefault();
    first.focus();
  }
}
