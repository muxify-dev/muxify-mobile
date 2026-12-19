# The Touch hold keeps Home's rows still

Decided on 2026-12-18, as step 3 of the Task "One list of Topics across Hosts". It builds the "No jumps" rule of
[ADR 0078](0078-home-replaces-the-host-screen.md).

## Problem

A Host pushes a Listing when anything on it changes. Home draws it at once, so a row can move while the user's finger
goes to it, and the tap lands on another row. With one list for every Host, a change from any Host can move rows
anywhere on screen.

## Decision

The Touch hold (`src/domain/touch-hold.ts`, `useRowHold` and `useHeldRows`) keeps the **order** of Home's rows from the
user's touch. It holds the order, not the content: the content of each row always comes from the newest Listing at once,
so a mark or a status never waits, except on a row that also changes height (below).

- **A touch** is a finger on the list (React Native's touch events on one view around the list and the tab swipe), or a
  scroll that a finger started and that still runs (the scroll phase of the SwiftUI `ScrollView` is not idle). The slide
  after a lift counts: a row must not move under a list that still slides. The scroll anchor stays as it is. A touch that
  never ends does not hold the list for good: a slide with no scroll phase event for 3 s is over, and the fingers clear
  when the app leaves the foreground or Home loses focus.
- **One hold over all the rows.** The hold judges the sequence of every Host's rows in display order (headers, titles and
  rows), because rows that one Host adds push every lower Host down. The sections report their rows to it; the single
  list of the next step uses the same place.
- **What counts as a move.** The sequence is made of keys, a row's id and its height. A change moves rows when a key of the
  sequence on screen is dropped or has another place (`movesRows`). Keys added after the last one move nothing. A Host's
  first answer is no special case: when its rows push the rows of a Host below them down, it moves them, and it waits like
  any move; when its rows come after every other row, it moves nothing. A row that gains or loses a line (a note, "No live
  Sessions", a Dormant line), or whose text can wrap differently, changes its height and so moves:
  `src/components/host-screen-row-height.ts` lists the fields of each row kind that change its height, and a test fails
  when the row view draws a line for a field that the list calls content. A **rename** is such a change: a long name
  wraps, and a Topic's or Session's name is not cut. A **mark** is not: the row view keeps the room of the mark whether or
  not the row has one (`MarkSlot`), so a mark that comes or goes cannot change the width that a label wraps in. A row
  with no mark shows a little more room before its chevron than it did before this ADR. A mark on a row whose height also
  changes in the same Listing (a rename, a new note) waits with that row, since the row is another key until the order
  moves.
- **While touched, the order does not change.** Rows that the newest Listing dropped stay, with their last content, and
  new rows wait. When the touch ends, the newest order shows.
- **A change that moves rows shows 0.5 s after the last change that moved rows**, and at most 2 s after the first one that
  still waits, so a Host that keeps moving rows still shows its order. The cap can show a move sooner than 0.5 s after it
  arrived: the move that arrives at 1.9 s of a wait shows at 2 s. A change that moves no row shows at once. A mark does
  not restart the 0.5 s.
- **The guarantee.** A touch that starts while a move waits, or less than 0.5 s after the move arrived, never sees it: the
  move shows when the touch ends. A burst of changes shows as one move. A row can still move in the 0.5 s before a touch
  when the touch lands after the move was due; the hold does not guard a tap.
- **The user's own actions** show at once when no finger is down: a collapse, a change of view, an opened row, a move of
  a card, and the result of a write. With a finger down they wait for the lift like any other move, since a finger that
  is down is not the one that made the change, and what the change brings (a Listing with an unrelated insert above the
  finger, or a reorder that was already held) must not move under it. A view that has just begun shows at once, a finger
  or not. The Host Server sends the events of a write before it answers the write (`HostServer.swift` in the desktop
  app: `run` reads again at line 849, then finishes the request; `markRead` and `view` do the same), so the Listing
  that is a write's result has arrived when its answer does. When a Host Write from Home's card or Board actions ends
  done and no finger is down, that Host's newest rows show at the answer (`useCardWrites`' `onDone`). No time window and
  no match of a Listing to a write is needed, and a Listing after the answer is held as any other. While the write runs,
  the hold works as usual. A chat answer and a write that fails show nothing at their end. A tmux write that the user picks as a Session Action (Bench,
  Unbench, and the rest) is their own write and counts like a card's (ADR 0083). An own change
  that shows at once takes the whole of its Host's newest rows with it, a move that was held for that Host included.
- **Two slots of a view switch** draw one view. The hold keeps one entry for each Host, with the view it was drawn for,
  so the slot that takes over keeps the order that a finger holds. A view that has just begun replaces the entry and
  shows at once.
- **The App Log** says "Touch hold: a move of rows waits" and "the move shows after N ms", so a held list shows in the log.
- **Not held:** a section's header (its state line has one height), and the Go to list, which is its own screen.

## Consequences

- **Known limit: an opened row across a swipe.** A section keeps which rows the user opened (the Bench, No Topic) in its
  own state, and the two slots of a swipe each have one. A row opened in the slot that leaves is closed again in the
  slot that takes over, and shows that as a move of the hold, after the lift. Master jumps there at once; the hold only
  delays it.
- A change that moves a row shows 0.5 s late. A Host that keeps pushing moves shows its order by 2 s. On the Board's one list this is not so for a move that would move a visible row: it waits for Show instead, with no time limit ([ADR 0083](0083-order-changes-wait-behind-show-when-they-move-a-row-on-screen.md)).
- A touch that opens a card's menu ends with the menu opening, so the list is not held behind the menu. The menu keeps
  the card that it was opened on.
- A pointer is a touch for the hold only where React Native reports it as one.
- The accessibility tree that `agent-device snapshot` reads can show the new order while the screen still shows the old
  one, so a suite proves the hold from the pixels, not the tree.
