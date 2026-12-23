# Each Pane Swipe waits for the edge pop

Decided on 2026-12-23, as decisions D1 and D2 of the planning page on the Back
Swipe and the Pane Swipe at the left edge. It replaces "The layers keep
yielding in the 24-point band" of
[ADR 0080](0080-the-back-swipe-is-uikits-edge-pop.md). The rest of ADR 0080
applies, and so do ADR 0034 (only the left edge goes back) and ADR 0063 (the
trackpad does not go back).

## Problem

UIKit's edge pop starts in a zone of its own: 40.2 points on the iPhone 17,
13 points on the iPad Pro 11-inch (read from the recognizer on the iOS 27.2
simulators). The layers yielded in a band of 24 points, and no layer waited
for the edge pop. On the iPhone a drag right that landed 24–40 points from
the edge was claimed by both, and the first to begin won: in the Chat View
the Pane Swipe begins at 10 points of travel and the edge pop at 15, so the
Pane Swipe took a drag that the user meant as Back. On the iPad a drag that
landed 13–24 points from the edge was taken by nobody.

## Decision

- **UIKit alone decides what the edge is.** The app has no band: `BACK_EDGE`,
  `startsAtBackEdge` and each `backEdge` are gone.
- **Each native Pane Swipe recognizer waits for the edge pop.** It is named
  `muxify.waitsForEdgePop`: the Surface's pan (the libghostty patch), the
  Chat View's `swipePan` and the Host Screen's tab swipe. The patched
  `RNSScreenStack` answers `shouldBeRequiredToFailByGestureRecognizer` yes for
  a recognizer with that name, as it does for a scroll view. The rule is in
  one place, and UIKit asks it for each touch, so a layer only sets the name.
- **The React Native layers yield by the stack's cancel.** The Mouse Layer and
  the inactive Pane cover have no native recognizer. When the edge pop
  begins, the stack's `cancelTouchesInParent` ends their touch.
- **The suites read the wiring.** A Debug build writes
  `Documents/muxify-edge-pop` (`EdgePopReport`, next to `UiStateWatch`): a
  line per named recognizer on screen, `waits` or `races`.
  `e2e/back-swipe.sh` reads it on the Terminal Screen and `e2e/chat-view.sh`
  in the Chat View. That the edge goes back is checked by hand on a phone.

## Considered Options

- **The band at UIKit's numbers, per device.** Rejected: the numbers are
  private settings of the recognizer, and they change with the device and
  the iOS version. The layers and UIKit would still race.
- **Keep the band.** Rejected: it is the bug.
- **Each layer calls `require(toFail:)` on the navigation controller's edge
  pop.** It works, but each layer must find its stack and wire it again when
  its view moves. The name keeps the rule in the stack's delegate.

## Consequences

A drag that lands in UIKit's zone waits until the edge pop fails before it
scrolls or swipes, as in a native pager. Outside the zone it fails at once,
and nothing waits. The inactive Pane cover starts its drag at 10 points of
travel, before the edge pop begins at 15, so at the edge a short Pane Swipe
preview can show before the cancel. The Mouse Layer starts its drag at 20,
after the edge pop has begun. A check on the phone shows whether the preview
can be seen.
