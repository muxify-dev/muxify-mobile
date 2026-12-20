# The Chat View scrolls under the glass bar

Decided on 2026-12-20, as the last part of decision D5 (A) of the native-drift planning page. It changes in part
[ADR 0094](0094-the-chat-view-uses-system-colours.md): its rejected option "the clear glass bar over the Chat View"
is now taken, and the band over the Chat View goes. It brings the Chat View under the rule of
[ADR 0092](0092-list-screens-scroll-under-the-glass-bar.md). The band over the Terminal View stays.

## Problem

ADR 0094 kept a band of `systemBackground` under the bar while the Chat View shows, because the native list
(`modules/chat-list`) started below the band. So the rows stopped below the bar, and the Chat View was the one list
in the app that did not scroll under the glass bar of iOS 26. Under the Chat View the colours are the system
colours, so a Back Swipe has nothing to blend, as on the list screens.

## Decision

- **The Chat View starts at the top of the screen, under the bar.** `ChatView` takes `barHeight` (from
  `useHeaderHeight`) and sits that far above its place in the Surface area. The Terminal Screen and the sub-agent's
  screen keep their `HeaderBand`: the band's padding stays for the Terminal View and the notices, and the Chat View
  draws over it.
- **The native list takes the bar's height as a top inset of its layout.** `ChatListLayout` puts the first row
  `topInset` below the top of the content, so at the top of the chat the first row starts below the bar, and a scroll
  takes the rows under it. The inset is part of the content, not `contentInset`, so `PlaceRule`, the saved reading
  place, the pin to the bottom and the "↓ new" pill work as before. A new `topInset` holds the place as any other
  change of the rows does.
- **A row all under the bar is not in view.** The list's `visible` event leaves it out, so a row that the bar blurs
  does not count as read.
- **The list names itself as the screen's top scroll view while it shows** (`setContentScrollView(_:for: .top)`), so
  the bar's scroll edge effect blurs the rows under the title and the buttons. UIKit finds a scroll view by itself only
  down the first subview of each level, and the list is not there. While the Terminal View shows, the list gives the
  name back.
- **The empty and start states start below the bar**: the Bottom Slot's top padding is the bar's height.

## Considered Options

- **`contentInset.top` on the list's scroll view.** Rejected: every offset of `PlaceRule` would then start at
  `-topInset`, and the place rules, the saved places and the Scroll log all assume that the content starts at 0.
- **Drop the band from the Terminal Screen while the Chat View shows.** Rejected: the Terminal View under the Chat
  View would get a new height and resize its Panes at each switch.

## Consequences

- The Surface area lets its children draw past its top while the Chat View shows. The Panes keep their own clip.
- The bar's height can change, as on a rotation. The list then moves its rows and holds the reading place.
