export function present<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`missing ${what}`);
  return value;
}

export function findIn(root: ParentNode, selector: string): HTMLElement {
  return present(root.querySelector<HTMLElement>(selector), selector);
}

export function closestTo(element: Element, selector: string): HTMLElement {
  return present(element.closest<HTMLElement>(selector), selector);
}
