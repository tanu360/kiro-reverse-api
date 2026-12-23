import { createContext, useContext } from "react";

export const HeadingIdContext = createContext<string | undefined>(undefined);

export function useHeadingId(): string | undefined {
  return useContext(HeadingIdContext);
}
