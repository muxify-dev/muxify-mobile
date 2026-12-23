/**
 * The back swipe, one rule for the whole app: only the left edge goes back.
 *
 * UIKit's edge pop alone decides which drag goes back: one that lands in its
 * zone at the left edge. Every other drag is the content's: a page's scroll,
 * a Pane Swipe, a swipe action. Each native layer with its own sideways drag
 * names its recognizer "muxify.waitsForEdgePop", and the stack makes it wait
 * for the edge pop. A screen turns the back swipe off with `useBackSwipe`.
 * See ADR 0034, ADR 0080 and ADR 0102.
 */

export type BackSwipe = 'edge' | 'off';

type StackOptions = {
  gestureEnabled: boolean;
  fullScreenGestureEnabled: boolean;
};

/**
 * The native stack's options for a mode. The layout's screenOptions use
 * 'edge'. The back swipe is UIKit's edge pop on every iOS: the iOS 26 content
 * pop stays off, so the stack gives it no touch.
 */
export function backSwipeOptions(mode: BackSwipe): StackOptions {
  return { gestureEnabled: mode === 'edge', fullScreenGestureEnabled: false };
}
