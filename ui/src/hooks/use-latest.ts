import { type RefObject, useInsertionEffect, useRef } from "react";

// Written before any layout effect runs, so every effect and handler reads this render's value.
export function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  useInsertionEffect(() => {
    ref.current = value;
  });
  return ref;
}
