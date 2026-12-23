import { type RefObject, useEffect, useState } from "react";

type WidthListener = (width: number) => void;

let sharedObserver: ResizeObserver | null = null;
const widthListeners = new WeakMap<Element, WidthListener>();

export function observeWidth(element: Element, listener: WidthListener): () => void {
  if (typeof ResizeObserver === "undefined") {
    listener(element.getBoundingClientRect().width);
    return () => undefined;
  }
  sharedObserver ??= new ResizeObserver((entries) => {
    for (const entry of entries) {
      widthListeners.get(entry.target)?.(entry.contentRect.width);
    }
  });
  widthListeners.set(element, listener);
  sharedObserver.observe(element);
  return () => {
    widthListeners.delete(element);
    sharedObserver?.unobserve(element);
  };
}

export function useElementWidth(ref: RefObject<Element | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    return observeWidth(element, (next) => {
      setWidth(Math.round(next * 2) / 2);
    });
  }, [ref]);
  return width;
}
