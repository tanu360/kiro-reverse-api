import { useCallback, useMemo, useState } from "react";

export function useSeriesToggle(keys: readonly string[]): {
  isHidden: (key: string) => boolean;
  toggle: (key: string) => void;
} {
  const [off, setOff] = useState<ReadonlySet<string>>(() => new Set());
  const signature = keys.join("\n");
  const hidden = useMemo(() => {
    const drawn = signature.split("\n");
    const next = new Set(drawn.filter((key) => off.has(key)));
    return next.size === drawn.length ? new Set<string>() : next;
  }, [signature, off]);
  const isHidden = useCallback((key: string) => hidden.has(key), [hidden]);
  const toggle = useCallback(
    (key: string) => {
      const drawn = signature.split("\n");
      setOff((current) => {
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
