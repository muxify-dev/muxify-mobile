# The Touch hold keeps Home's rows still

Decided on 2026-12-18, as step 3 of the Task "One list of Topics across Hosts". It builds the "No jumps" rule of
[ADR 0078](0078-home-replaces-the-host-screen.md).

## Problem

A Host pushes a Listing when anything on it changes. Home draws it at once, so a row can move while the user's finger
goes to it, and the tap lands on another row. With one list for every Host, a change from any Host can move rows
anywhere on screen.

## Decision

The Touch hold (`src/domain/touch-hold.ts`, `useTouchHold`) keeps what Home draws of a Listing from the user's touch.

- **A touch** is a finger on the list (React Native's touch events on the view around it), or a scroll that a finger
  started and that still runs (the scroll phase of the SwiftUI `ScrollView` is not idle). The slide after a lift counts:
  a row must not move under a list that still slides. The scroll anchor stays as it is.
- **While touched, nothing shows.** The newest Listing shows when the touch ends; the ones it overtook never show.
- **A change that moves a row shows 0.5 s after it arrives**, and a newer change restarts the 0.5 s. A touch that begins
  in that time holds it. A change *moves a row* when a row of the list on screen is dropped, or has another place
  (`movesRows`, compared by row ids). Rows added after the last one, and rows where there were none (the first Listing),
  move nothing. A change that moves none (a mark, a name, a status) shows at once when no finger is down.
- **The user's own write** (`useHostWrites`, every Host Write) shows the Listing that follows it at once, under a finger
  too: for 5 s after the write starts or ends, a change from that Host is taken as its result.
- **One place.** `useTouchHold` is the only way a Host's Listing reaches the rows. Each Host's section reads its Listing
  through it today. The single list of the next step puts the hold above the list, with the same module. Home's
  `useListTouch` is the one source of the touch.
- **Not held:** a section's header (its state line has one height, so it moves no row), the user's own actions that
  change what is shown (open the Bench, change the view, collapse), and the Go to list, which is its own screen.

## Consequences

- A change that moves a row shows 0.5 s late. A Host that keeps pushing moving changes less than 0.5 s apart shows none
  until it is quiet.
- A touch that opens a card's menu ends with the menu opening, so the list is not held behind the menu. The menu keeps
  the card that it was opened on.
- A pointer is a touch for the hold only where React Native reports it as one.
- The accessibility tree that `agent-device snapshot` reads can show the new order while the screen still shows the old
  one, so a suite proves the hold from the pixels, not the tree.
