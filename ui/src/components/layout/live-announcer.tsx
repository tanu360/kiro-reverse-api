import { type JSX, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { subscribeAnnouncements } from "@/lib/announce";

const CLEAR_MS = 7000;
// Empty first, fill a beat later, so the same line twice is read twice.
const FILL_MS = 50;

// Stay mounted: a live region must exist before its text changes. No role, by design.
export function LiveAnnouncer(): JSX.Element {
  const [polite, setPolite] = useState("");
  const [assertive, setAssertive] = useState("");

  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const later = (fn: () => void, ms: number) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        fn();
      }, ms);
      timers.add(timer);
    };
    const unsubscribe = subscribeAnnouncements(({ text, assertive: urgent }) => {
      const set = urgent ? setAssertive : setPolite;
      set("");
      later(() => {
        set(text);
        later(() => {
          set((current) => (current === text ? "" : current));
        }, CLEAR_MS);
      }, FILL_MS);
    });
    return () => {
      unsubscribe();
      for (const timer of timers) clearTimeout(timer);
    };
  }, []);

  return createPortal(
    <div className="sr-only" data-slot="live-announcer">
      <div aria-atomic="true" aria-live="polite">
        {polite}
      </div>
      <div aria-atomic="true" aria-live="assertive">
        {assertive}
      </div>
    </div>,
    document.body,
  );
}
