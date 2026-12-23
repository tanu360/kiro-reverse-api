import { useEffect, useState } from "react";

// Base UI animates entry only if `open` turns true after the popup root has mounted.
export function useOpenAfterMount(open: boolean | undefined): boolean | undefined {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);
  return open === undefined ? undefined : open && mounted;
}
