# The Host Screen does not show where the Attach is

Decided on 2026-12-14, in Gleb's answer D8 on the Sessions and menus proposal.

> Changed in part by [ADR 0115](0115-home-can-mark-the-last-opened-card.md): Home can mark the card that the user opened last.
>
> Changes in part [ADR 0024](0024-the-host-screen-has-the-macs-two-views-and-go-to.md) and [ADR 0044](0044-the-phone-draws-the-bench-line.md): the Bench peek goes.

The row of the Session that the Attach was on said the phase of the Attach ("Connected", "Disconnected"…), and the closed Bench row showed the place of the Attach under it, as the Mac shows the card of its Location. Only a Session row could say the phase, so on a Board-only Host it showed only for a Session in No Topic, and that Session's row then sat under the Bench row, which looked wrong. Gleb asked why a user would care.

A user does not need it. A tap on any row already goes to the right place: back to the live Connection, or to another Session. The Terminal Screen says when the Connection drops, and the user comes to the Host Screen with Back, so the user knows where the phone is. The Mac shows its Location because its Window shows that place next to the Sidebar; the phone's Host Screen covers the Terminal.

## Decision

- **No row shows the phase of the Attach.** The row of its Session looks like any other row. A swipe on it and its menu keep Disconnect.
- **There is no Bench peek.** A closed Bench row shows only itself, and a No Topic Session shows only in the open No Topic row.
- **The row of the Attach is found by tmux's id of its Session** (`AttachState.sessionId`), so a rename on the Mac keeps Disconnect on it. Before tmux names the Session, and on a row with no id, the name decides (`isAttachedRow` in `src/domain/host-screen.ts`).

## Considered Options

- **Show the phase only while the Attach reconnects or after it drops.** Rejected: the Terminal Screen already says it, and a tap starts a new Connection anyway.
- **Show the phase on the place of the Attach: its Topic card, Board Session card or Session row, and move the No Topic peek under the No Topic row.** Rejected for the same reason: it answers a question the user does not ask.

## Consequences

- The peek's bugs go with its code: a peek row with no Bench row, a peek from an Attach that dropped long ago, and the old Topic's card after the Mac moves the Session.
- `e2e/board-sessions.sh` finds the attached Session in the No Topic row, not under the Bench row.
