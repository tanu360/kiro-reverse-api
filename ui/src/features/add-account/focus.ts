import { type RefObject, useCallback, useEffect, useState } from "react";

type FocusTarget = RefObject<HTMLElement | null> | (() => HTMLElement | null | undefined);

function focusField(element: HTMLElement | null | undefined): void {
  if (!element) return;
  element.focus();
  element.closest<HTMLElement>('[data-slot="field"]')?.scrollIntoView?.({ block: "nearest" });
}

function isCoarsePointer(): boolean {
  return window.matchMedia?.("(pointer: coarse)").matches ?? false;
}

export function stepFocus(formId: string, control: FocusTarget): FocusTarget {
  return () => {
    if (isCoarsePointer()) return document.getElementById(formId);
    return typeof control === "function" ? control() : control.current;
  };
}

export function useFocusAfter(busy: boolean): (target: FocusTarget) => void {
  const [request, setRequest] = useState<{ target: FocusTarget; done: boolean } | null>(null);

  useEffect(() => {
    if (busy || !request || request.done) return;
    request.done = true;
    const { target } = request;
    focusField(typeof target === "function" ? target() : target.current);
  }, [busy, request]);

  return useCallback((target: FocusTarget) => setRequest({ target, done: false }), []);
}
