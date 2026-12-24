# The back swipe is UIKit's edge pop

This decision replaces the "Decision" of
[ADR 0034](0034-only-the-left-edge-goes-back.md): the limited iOS 26 content
pop and the patch that limited it. The rule of ADR 0034 still applies: only
the left edge goes back, on every screen, and a drag in the content is the
content's. ADR 0063 still applies: the trackpad does not go back.

[ADR 0102](0102-each-pane-swipe-waits-for-the-edge-pop.md) replaces "The layers
keep yielding in the 24-point band": each Pane Swipe waits for the edge pop.

## Problem

ADR 0034 made the iOS 26 content pop the back swipe, and limited it to the
24-point band with a patch to `react-native-screens`. The patch kept where
the finger landed and checked the band against it. That check sometimes
failed: a drag from x = 2 did not go back. `e2e/back-swipe.sh` failed about
once in ten runs, on the Terminal Screen with a Mouse Layer over two Panes
and on a narrow page in the Web View (issue #291). A probe of the patch
showed the right landing point in each run it saw, and it saw no failure, so
the cause is not proved. It is in the path from the stack to the content
pop, and each fix there is more patch on top of the stack's touch handling.

## Decision

The back swipe is UIKit's edge pop, `interactivePopGestureRecognizer`, on
every iOS. The content pop stays off: `backSwipeOptions` gives
`fullScreenGestureEnabled: false`, so the stack gives it no touch.

- **No band of our own for the stack.** UIKit decides where its edge
  begins. The app does not tune it, and gives no `gestureResponseDistance`.
- **The patch keeps only `RNSTakeNoScroll`** for both recognizers (ADR 0063).
  The landing point and its checks are gone.
- **The layers keep yielding in the 24-point band.** The Surface
  (`backEdge`), the Mouse Layer and the inactive Pane cover
  (`startsAtBackEdge`) and the Host Screen's tab swipe fail a drag right that
  lands in the band, so they never compete with the edge pop.
- **Two modes, as before.** `useBackSwipe('off')` turns the edge pop off; the
  Terminal Screen does so while a Selection is open.
- **A scroll view waits for the edge pop.** The stack makes every scroll view
  wait for it, so the edge goes back also on a page that scrolls sideways.

## Considered

- **Fix the landing check in the patch.** It keeps a band the app tunes and
  the e2e check of the edge. But the bug is in how the stack and UIKit hand
  touches to the content pop, and the patch grows with each fix and each
  upgrade of `react-native-screens`.
- **A back swipe of our own, a pan recognizer that pops.** Full control, but
  it must draw the interactive transition itself, and the stack's pan works
  only with a custom animation on swipe.
- **Keep the content pop from anywhere.** It is the bug of ADR 0034: a drag
  in the middle of a page goes back or scrolls, by the width of the page.

## Consequences

No e2e suite can check that the edge goes back. A synthetic touch from
XCTest, as agent-device sends, never starts UIKit's edge pop: not a pan from
x = 0 or 2, not `gesture swipe left-edge`, not a slow pan, also on Settings.
`e2e/back-swipe.sh` checks what a test can: a drag from the edge band
changes no Pane and sends no mouse events, and a drag from the middle never
goes back, on the Terminal Screen, Home and the Web View, with the content
pop off. That the edge goes back is checked by hand on a phone.

UIKit's edge band is its own, and can be narrower than the 24 points where
the layers yield. A drag that lands between the two can then do nothing.
