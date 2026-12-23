// Private mode or blocked site data can make the storage accessor itself throw.

type StorageArea = "local" | "session";

function getArea(area: StorageArea): Storage | null {
  try {
    return area === "session" ? window.sessionStorage : window.localStorage;
  } catch {
    return null;
  }
}

export function readStorage(key: string, area: StorageArea = "local"): string | null {
  try {
    return getArea(area)?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function writeStorage(key: string, value: string | null, area: StorageArea = "local"): void {
  try {
    const storage = getArea(area);
    if (!storage) return;
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
  } catch {
    // The setting still applies to this page.
  }
}
