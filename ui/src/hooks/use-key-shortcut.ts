import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef } from "react";

const TYPING_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);
const KEY_WIDGETS =
  '[role="tablist"], [role="radiogroup"], [role="toolbar"], [role="slider"], [role="menu"], [role="menubar"], [role="listbox"], [role="grid"], [role="tree"], [role="combobox"], [role="spinbutton"]';
const OPEN_OVERLAY = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

function ownsKeys(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (
    target instanceof HTMLElement &&
    (target.isContentEditable || TYPING_TAGS.has(target.tagName))
  )
    return true;
  return target.closest(KEY_WIDGETS) !== null;
}

function matches(event: { key: string }, keys: readonly string[]): boolean {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  return keys.includes(key);
}

function plain(event: {
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
}): boolean {
  return !(event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented);
}

export function useKeyShortcut(
  keys: readonly string[],
  handler: (event: KeyboardEvent) => void,
  enabled = true,
): void {
  const latest = useRef({ keys, handler });
  latest.current = { keys, handler };

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!plain(event) || event.repeat || !matches(event, latest.current.keys)) return;
      if (ownsKeys(event.target) || document.querySelector(OPEN_OVERLAY)) return;
      latest.current.handler(event);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [enabled]);
}

// React bubbles keys from portalled child layers here, so they must be ignored.
export function scopedShortcuts(
  bindings: readonly { keys: readonly string[]; run: (() => void) | undefined }[],
): (event: ReactKeyboardEvent<HTMLElement>) => void {
  return (event) => {
    if (!plain(event) || !(event.target instanceof Node)) return;
    if (!event.currentTarget.contains(event.target) || ownsKeys(event.target)) return;
    const binding = bindings.find(({ keys }) => matches(event, keys));
    if (!binding?.run) return;
    event.preventDefault();
    binding.run();
  };
}
