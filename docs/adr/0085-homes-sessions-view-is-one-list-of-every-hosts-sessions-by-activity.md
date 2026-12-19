# Home's Sessions view is one list of every Host's Sessions, by activity

Decided on 2026-12-19, as step 6c of the Task "One list of Topics across Hosts" (decision D7). It builds on
[ADR 0082](0082-home-shows-one-list-of-the-topics-of-every-host.md) and [ADR 0084](0084-each-host-has-a-colour-that-marks-its-cards-on-home.md).

> Supersedes in part:
> - [ADR 0078](0078-home-replaces-the-host-screen.md), where the Sessions view has one section for each Host, with a header that collapses it. The Board view already left that rule in ADR 0082.
> - [ADR 0082](0082-home-shows-one-list-of-the-topics-of-every-host.md), where the Sessions view keeps one section for each Host and has no Hide.

## Problem

The Sessions view was the one place on Home that still had a section and a header for each Host, in tmux's order. The user had to scroll past a Host to see the busy Sessions of the next. The No Topic row of the Board view listed the Sessions of each Host apart in the same way.

## Decision

- **One list.** The Sessions view shows the Sessions of every Host that is on and not hidden as one list. The open No Topic row of the Board view does the same for its Sessions.
- **The order is by activity**, most recent first (`byActivity`, `src/domain/session-order.ts`). A tie goes by the Host's place in Settings, then by Session name. A Session of a Host whose Listing has no `activity` goes after the others, in tmux's order. A Host with `sidebar.sessions` off also shows its Sessions in the view: the Mac's Config decides the Mac's Sidebar, and the Sessions view on the phone is the user's own choice (`tabInView` in `src/domain/host-screen.ts`).
- **The order is frozen while on screen.** It is computed when the Sessions view comes on screen (Home opens, the view switches to Sessions, Home comes back from another screen, the app returns from the background) and when the No Topic row opens. Then it stays: a new Session goes at the end, a gone Session leaves, and the Touch hold (ADR 0081) keeps rows still under a finger. A Session keeps its place through a rename, as its tmux id names it. The content of a row updates in place. A pull to refresh computes the order again, and it applies every order change that waits behind the pill of ADR 0083, on the Board and in the Sessions view, as Show does.
- **A Host that answers late** puts its Sessions in by activity, as its first answer, and not at the end.
- **No Host headers, no collapse.** The state of a Host shows in the strip line (ADR 0082). New Session and the Host Options, with Hide, are in Home's ⋯ menu, in the Host's submenu. The saved `collapsedHosts` setting goes, and a file that has it reads as before.
- **The order wait** (ADR 0083) now covers the Sessions view too: the pill shows when a change of order waits behind a touch.
- **Each row names its Host** (ADR 0086): in grey at the end of its line on every shown Host but the first, while more than one Host is shown; its accessibility label names the Host.
- **Go Home** (ADR 0078) scrolls the Sessions view to the first Session row of that Host, and to nothing when the Host has none.
- **Go to stays grouped by Host** (ADR 0032, ADR 0077).

## Consequences

- The Sessions view and the No Topic row share one pure function, `freeze`, with Jest tests; the hook `useFrozenOrder` holds its state.
- A Session that the user is busy in rises to the top only when the order is computed again, not while the user reads the list.
- The e2e suites that pressed a Host header in the Sessions view use Home's ⋯ menu.
