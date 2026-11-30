// The package's own types leave out this file. It is the Resetter that React Native's Modal also uses.
declare module '@react-native/virtualized-lists/Lists/VirtualizedListContext' {
  import type { ReactNode } from 'react';

  /** Makes the lists inside it top-level lists, which scroll on their own, and not cells of the list around them. */
  export function VirtualizedListContextResetter(props: { children: ReactNode }): ReactNode;
}
