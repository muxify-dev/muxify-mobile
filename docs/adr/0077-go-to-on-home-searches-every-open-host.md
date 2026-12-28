# Go to on Home searches every open Host

Decided on 2026-12-16, on the Task "Remove the Host Screen: Home shows the Board of every Host" (D6 and D7, which Gleb made on 12-16).

> Changes in part [ADR 0059](0059-go-to-from-another-screen-is-its-own-sheet.md): Home has a Go to field of its own, as the Host Screen has.

> Changed in part by [ADR 0112](0112-the-host-row-picks-where-a-new-thing-goes.md): ＋ does not ask for the Host first. A Host row in the sheet picks it.

Home shows the Board of every Host (#267), but Go to and ＋ were only in the Host Screen's bar. The Host Screen is to go, so Home needs both first.

## Decision

- **Home has the Host Screen's bar**: the Go to field, then ＋. ⌘P puts the keys in the field, and ⌘N is New Topic.
- **Go to on Home searches every open Host.** A Host whose section is collapsed holds no Connection, so it has no group. The list has one group for each open Host, in the Settings order, under the Host's name. Each Host ranks its own group (ADR 0032), and a Host that is slow or cannot be reached keeps only its own group waiting. Each group is its own Go to (`HomeGoToGroup`), on the field that all groups share.
- **The List Keys go across the groups.** A key at the last row of a group goes to the first row of the next group with rows, and back the other way. Only the group that has the keys shows the highlight. Return picks in the first group with rows, or waits for the first group's answer (`src/domain/home-go-to.ts`).
- **＋ asks for the Host first**, in a short sheet, and ⌘N opens the same step. With one Host turned on, it does not ask. New Topic goes on to its sheet. New Session at a folder goes back to Home, whose Go to then lists only that Host's folders.
- **Each section's ⋯ keeps its New Topic** for that Host.
- The Go to sheet over the Terminal Screen and the Web View keeps its one Host (ADR 0059).

## Considered Options

- **One list ranked across Hosts.** Rejected: each Host ranks only its own rows, and their scores do not compare.
- **＋ as a menu with a submenu for each Host.** Rejected: ⌘N cannot open a menu, and D6 asks for the same step from both.

## Consequences

- The groups do not yet keep the scroll anchor of Home's sections (D4): the Go to list is a Form, as on the Host Screen.
