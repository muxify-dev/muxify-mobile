# The trackpad does not go back

This decision replaces the "A trackpad scroll follows the same rule" point of
[ADR 0034](0034-only-the-left-edge-goes-back.md). The rest of ADR 0034 still
applies: only a finger at the left edge goes back.

## Problem

On an iPad with a trackpad and a keyboard, one action had a different input
on each screen, and some actions had no input at all:

- **Back.** A two-finger scroll to the right went back only when the pointer
  was in the 24-point band at the left edge. Nobody aims a pointer at a band
  that has no mark, so it was a gesture that worked by chance. No key went
  back.
- **The Pane Swipe.** A two-finger scroll sideways changed the Pane in the
  Terminal View only. In the Chat View it did nothing, though a finger
  changes the Pane there.
- **The Host Screen tab.** A finger swipe on the tab control or the bar
  changed the tab. A trackpad scroll did not.
- **Disconnect.** The attached Session's row offered it only in a swipe
  action, and a swipe action takes a finger only. A pointer had no way.

## Decision

The content swipes, and keys go back.

- **A two-finger scroll is always the content's sideways drag.** It changes
  the Pane in the Terminal View and in the Chat View, and changes the tab on
  the Host Screen, wherever the pointer is, the edge band too. It never goes
  back.
- **The back pops take no scroll.** A patch to `react-native-screens` sets
  `allowedScrollTypesMask` to none on `interactivePopGestureRecognizer` and
  `interactiveContentPopGestureRecognizer`. So a scroll never reaches them.
  `TrackpadScroll` no longer fails a scroll that starts in the band.
- **Back is ⌘[,** a Keyboard Shortcut, as in the iPad's browsers. It does what
  Back in the Header does, so on the Terminal Screen it keeps the Attach
  (ADR 0007). Back in the Header stays the pointer's way back.
- **⇧⌘] and ⇧⌘[ go to the next and previous Pane,** with the order and the
  wrap of the Pane Swipe (`select-pane -t :.+` and `:.-`), and with its
  animation.
- **The Chat View takes a sideways scroll only.** Its trackpad view fails an
  up or down scroll, and the conversation scrolls. The list's own pan waits
  for it to fail, as it waits for the back pop.
- **The Host Screen tab takes a sideways scroll** on the tab control or on
  the bar at the bottom, as a finger swipe does. `TabSwipe` has a
  continuous-scroll pan on the navigation controller's view, beside its
  finger drag, and it begins only when the pointer is on those places and the
  scroll goes sideways. Elsewhere on the Host Screen, a scroll is the list's.
  It does not go back. (Amended 2026-12-13: a first try made `board-sessions`
  fail, because the suite's `label="Reopen"` matched three elements in
  agent-device's fallback snapshot. #183 presses the button by its role.)
- **A row's swipe action stays touch-only.** A pointer reaches the same
  action through the row's menu (a secondary click). The attached Session's
  menu now has Disconnect.

Touch does not change: a finger in the edge band goes back, and a finger
anywhere else is the content's.

## Considered

- **Keep the band for the trackpad (ADR 0034).** It matches touch on paper.
  In use, the band is 24 invisible points, and a scroll a little to the right
  of it changed the Pane instead.
- **A two-finger scroll from anywhere goes back, and the content takes only
  a click-drag.** That is the iPad's own rule in most apps. But a click-drag
  on the Surface selects text, and the Pane Swipe and the tab would then have
  two trackpad gestures, one for each screen.
- **A swipe action for the pointer.** SwiftUI swipe actions take touches
  only, and the row's menu already lists the same actions.

## Consequences

The patch to `react-native-screens` must move with each upgrade. No e2e
suite can send a trackpad scroll, so the scroll parts are checked by hand on
an iPad with a trackpad: a scroll right from the edge band changes the Pane
and does not go back, a scroll sideways in the Chat View changes the Pane
and an up or down one scrolls the conversation. The same check covers a
sideways scroll on the Host Screen's tab control and bar, which changes the
tab.
`e2e/command-keys.sh` checks ⌘[, ⇧⌘] and ⇧⌘[ from a hardware keyboard.
