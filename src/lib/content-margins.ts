import { createModifier } from '@expo/ui/swift-ui/modifiers';

/** Top space of a SwiftUI list's scrolling content, as tall as the Banner. Native side: `modules/content-margins`. */
export const contentMargins = ({ top }: { top: number }) => createModifier('contentMargins', { top });
