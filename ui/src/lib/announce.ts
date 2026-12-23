interface Announcement {
  text: string;
  assertive: boolean;
}

type Listener = (announcement: Announcement) => void;

const listeners = new Set<Listener>();

export function announce(text: string, options: { assertive?: boolean } = {}): void {
  const announcement = { text, assertive: options.assertive ?? false };
  for (const listener of listeners) listener(announcement);
}

export function subscribeAnnouncements(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
