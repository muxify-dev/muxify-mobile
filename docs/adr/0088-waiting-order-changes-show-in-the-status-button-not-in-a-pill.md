# Waiting order changes show in the status button, not in a pill

Decided on 2026-12-19, as decision W2 of the planning page, after the user said that the UI jumps and that updates
should not cover the list. It supersedes the pill part of
[ADR 0083](0083-order-changes-wait-behind-show-when-they-move-a-row-on-screen.md). The rest of ADR 0083 stays: which
changes wait, the viewport probe, the apply on leave, and the apply at a pull
([ADR 0085](0085-homes-sessions-view-is-one-list-of-every-hosts-sessions-by-activity.md)).

## Decision

- **The pill is gone** (`order-wait-pill.tsx`). Nothing is drawn over the list for a change that waits.
- **The status button of [ADR 0087](0087-a-hosts-state-shows-on-its-cards-and-in-the-bar-not-in-a-row.md) also says
  the wait.** It shows while some Host has a state or some order change waits. A badge on it counts the waiting
  changes, and its menu has Show ("Show N changes from {Host}") above the Hosts' states. Show calls `hold.show()`, as the
  pill's tap did. With no Host state, its glyph is `arrow.up.arrow.down`.
- **A waiting change applies by itself when no row on screen would move.** This was already so, and it is kept: the
  hold asks the viewport probe again at each lift of a finger and at the end of each scroll (`epoch` in `touch-hold.ts`
  goes up at both), so a change that moved rows on screen but does not any more, because the user scrolled, applies after
  the settle time. A test proves it (`asks for the rows on screen again when a touch ends`).
- **The touch hold stays** ([ADR 0081](0081-the-touch-hold-keeps-home-rows-still.md)): while a finger is down, nothing
  moves. A pull still applies the waiting changes.

## Consequences

- A change that waits is one badge in the bar. The list has no overlay, so it is the scroll view alone.
- Show is one tap deeper than the pill was (button, then item). The count is visible without a tap.
