import { useCallback, useMemo, useState } from "react";

/**
 * Which of a chart's series its legend has switched off. `keys` are the series the chart draws
 * now; a switched-off key that is not among them is kept for when it returns. Hiding the last
 * visible series shows them all again, so a chart is never left blank by its own legend.
 */
export function useSeriesToggle(keys: readonly string[]): {
  isHidden: (key: string) => boolean;
  toggle: (key: string) => void;
} {
  const [off, setOff] = useState<ReadonlySet<string>>(() => new Set());
  const signature = keys.join("\n");
  const hidden = useMemo(() => {
    const drawn = signature.split("\n");
    const next = new Set(drawn.filter((key) => off.has(key)));
    // Another range may draw only series that were switched off: show them then.
    return next.size === drawn.length ? new Set<string>() : next;
  }, [signature, off]);
  const isHidden = useCallback((key: string) => hidden.has(key), [hidden]);
  const toggle = useCallback(
    (key: string) => {
      const drawn = signature.split("\n");
      setOff((current) => {
        // From what the chart shows now, which may differ from what was switched off before.
        const next = new Set([...current].filter((item) => !drawn.includes(item)));
        for (const item of hidden) next.add(item);
        if (!next.delete(key)) next.add(key);
        if (drawn.every((item) => next.has(item))) for (const item of drawn) next.delete(item);
        return next;
      });
    },
    [signature, hidden],
  );
  return { isHidden, toggle };
}
