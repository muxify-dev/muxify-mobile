# A Host that has not answered is not seen by the Touch hold

Decided on 2026-12-19, as decision W3 of the planning page. It corrects how
[ADR 0083](0083-order-changes-wait-behind-show-when-they-move-a-row-on-screen.md) applies "a Host that the hold has not
seen shows at once".

## Problem

A Host's feed reports an empty board before its first answer. The hold took that empty Listing for rows that the user
had seen, so the first real answer of a never-seen Host was a change of order of a Host that was known. It waited behind
Show, or showed late, and the Host's cards did not come in.

## Decision

- **Only a Host that has answered is a unit of the list.** `HomeBoard` and `HomeSessions` give the hold the boards of the
  feeds that have `answered` (`firstReadAnswered`). Before that the Host is not in the hold, so the hold has not seen it.
- **A Host that the hold has not seen joins at once** when no finger is down, whatever the sort keys of its cards, and
  at the lift when a finger is down, so no card comes in under the finger. The user's own choices (hide and show a Host)
  still show at once.
- A Host that answered, then fails or reads again, keeps its unit: its state shows on its cards (ADR 0087). `useAnsweredBoards`
  keeps its last answered board while its feed reports no answer, so its rows do not leave with its state.
