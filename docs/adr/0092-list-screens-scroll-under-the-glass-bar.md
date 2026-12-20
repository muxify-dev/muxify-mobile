# List screens scroll under the glass bar; the band stays over the terminal

Decided on 2026-12-19, as decision D5 (A) of the native-drift planning page. It comes after
[ADR 0091](0091-the-terminal-theme-paints-only-the-terminal-view.md), which gave the chrome the system colours.

## Problem

Home put its list below the navigation bar: the bar had no colour, and `HeaderBand` painted a band of the stack's
background behind it. The route sheets had the opaque bar of the stack's `screenOptions`. So the rows stopped below the
bar, and the iOS 26 scroll edge effect never showed. Every system list scrolls under a clear glass bar.

The band exists so that two different colours do not blend across the one bar of the stack during a Back Swipe. Between
two list screens, both in the system colours, there is nothing to blend.

## Decision

- **Home, Settings and its pages, and the route sheets have the clear system bar.** The rows scroll under it, and the
  stack's scroll edge effect (react-native-screens `scrollEdgeEffects`, `automatic` by default) blurs them there, so
  the bar's title and buttons stay readable. In `_layout.tsx` these screens take `glassBar`, a transparent
  `headerStyle`.
- **The band stays on the Terminal Screen, the Web View and the Chat View's sub-agent screen.** There the band must
  match the terminal or the page under it, as ADR 0091 says. The Chat View draws over that band and scrolls under
  the glass bar: [ADR 0097](0097-the-chat-view-scrolls-under-the-glass-bar.md).
- **On Home, the bar's height comes from React Native, not from UIKit's safe area.** Each SwiftUI Host of Home
  ignores its top safe area, as before: a Host that moves, or that was on show while Go to changed the bar, keeps an
  old top inset (a first build that used the safe area showed a gap of 47 points after Go to closed). The list's scroll
  view and the Go to list take `safeAreaPadding(.top, barHeight)` with `barHeight` from `useHeaderHeight`, through a
  modifier of our own (`modules/safe-area-padding`), because `@expo/ui` has none. So the scroll starts at the top of the
  screen, under the bar, its content starts below the bar, and a scroll to a Host's card puts the card below the bar.
  In `TabSwipe` the tabs come before the segmented control, because react-native-screens gives the edge effect to the
  first scroll down the first children.
- **The segmented control floats over the list and moves with it.** It stays in its own SwiftUI Host above the tabs, so
  a sideways swipe on it still changes the Home view and it does not slide with the tabs. The list's scroll tells its
  offset on the UI thread (`useScrollGeometryChange` with a worklet), and the control moves by the same amount, so it
  scrolls under the bar with the first rows. The list's content starts below the control.
- **A Banner on Home floats below the bar** (`NoticeLayer`'s `bannerTop`), not under it.

## Considered Options

- **Keep the band everywhere (D5 B).** Rejected: it keeps the one look on Home and in the sheets that is not iOS.
- **The segmented control as the first row of each list.** Rejected: it would slide sideways with its tab during a
  swipe, and a swipe on the control would no longer change the Home view.
- **The segmented control fixed below the bar.** Rejected: then the rows scroll under the control, not under the bar.

## Consequences

- The segmented control's Host lays out below the bar and only moves from there, so it never has a top inset to keep.
- The order wait (ADR 0083) takes the part of the scroll view's frame below the bar: a row under the bar is not on
  screen. ADR 0083 keeps still the rows that the user reads, and the scroll edge effect blurs a row under the bar, so
  nobody reads it there. A change of such a row that shifts the rows below the bar still waits, as ADR 0083 says of a
  row above the viewport. The whole-app tests give the scroll view a frame from the top of the screen, and put the rows
  on screen well below the bar.
