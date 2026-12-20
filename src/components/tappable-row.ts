import { contentShape, dynamicTypeSize, shapes } from '@expo/ui/swift-ui/modifiers';

/**
 * Makes a whole row tappable, not just the words in it.
 *
 * SwiftUI hit-tests the visible parts of a stack — the Text and the Image —
 * and not the Spacer between them. Without this the middle of a row does
 * nothing, and only the name or the chevron at the far end opens it, which
 * reads as a row that is broken rather than one that is picky.
 */
export const TAPPABLE_ROW = contentShape(shapes.rectangle());

/**
 * Lets the text of a dense list follow the phone's text size up to the first
 * accessibility size, and no further. Home's cards, Go to's rows and the
 * Title Sheet's rows put a name, a detail line, a Host name and a mark side
 * by side: past this size a name no longer fits beside them and each row
 * becomes a column of single words. The rows still grow with the text.
 */
export const DENSE_ROW_TEXT = dynamicTypeSize({ max: 'accessibility1' });
