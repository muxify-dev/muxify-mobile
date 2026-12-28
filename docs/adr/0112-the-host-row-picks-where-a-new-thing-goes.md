# The Host row picks where a new thing goes

Decided on 2026-12-28, at the user's request. It changes one part of
[ADR 0077](0077-go-to-on-home-searches-every-open-host.md): ＋ asked for the Host first, in a sheet of its own.

## Problem

With two or more Hosts shown, each New Topic and each New Session at a folder began with a page that listed the Hosts,
also when the user wanted the usual one. After that page the Host could not change: a user who picked the wrong one
had to cancel and type the title again.

## Decision

- **＋ and ⌘N open on the first shown Host**, in the Settings order. There is no page before.
- **New Topic has a Host row above the Title**: the word Host, the picked Host's name, and a menu of the shown Hosts.
  The typed title stays when the Host changes. When a Host refuses the Topic, the sheet stays open, and the user can
  pick another Host and send the same title. The row is locked while a Create runs or its end is not known.
- **After Create there is no Host row**: the Topic is on its Host, and the folder step lists that Host's folders.
- **New Session at a folder has the same row above the folders.** A pick lists the folders of that Host for the text
  that is in the field.
- **A Host's own New Topic**, in its ⋯ submenu, opens the sheet on that Host.
- With one Host shown there is no Host row.

The app never picks another Host by itself. When the picked Host cannot be reached, the Create says so.

## Alternatives

- **Keep the page.** Rejected: it is one more tap for each new thing, and it hides the choice after it is made.
- **Start on the Host of the last new Topic.** Rejected: the sheet would open on a different Host from day to day, and
  a quick title and Return could go to the wrong one.
- **The folders of all Hosts in one list.** Rejected: two Hosts often have the same folders, so each would show twice.

## Consequences

- The Mac's palette has buttons for the same choice (desktop ADR 0150), and starts on Local. A phone has no local
  machine, so it starts on the first shown Host.
