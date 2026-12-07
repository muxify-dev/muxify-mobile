import { createContext, useContext } from 'react';

export const InsetContext = createContext(0);

/** The Banner's height with its gap, or 0 while there is none. A list passes it as a top space. */
export function useNoticeInset(): number {
  return useContext(InsetContext);
}
