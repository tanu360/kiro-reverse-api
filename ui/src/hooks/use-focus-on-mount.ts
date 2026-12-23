import { type RefObject, useLayoutEffect } from "react";

export function useFocusOnMount(ref: RefObject<HTMLElement | null>, enabled = true): void {
  useLayoutEffect(() => {
    if (enabled) ref.current?.focus();
  }, [ref, enabled]);
}
