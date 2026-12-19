# A Host's name marks its cards on Home, not a colour

Decided on 2026-12-19, after the user used [ADR 0084](0084-each-host-has-a-colour-that-marks-its-cards-on-home.md) on a
phone. It supersedes ADR 0084.

## Problem

The colour bar on a card said which Host it belongs to, but on the desktop Muxify a coloured stripe means the status of
an Agent, not a machine. The same colour meant two things across the two apps.

## Decision

- **The Host's name marks the card.** Grey (the secondary label colour), caption size (13 pt), smaller than the title,
  at the end of the line of each card and Session row, before the Agent mark slot. One line, truncated at the end. There
  is no coloured bar anywhere: not on cards, Session rows, the strip line, Settings or the Host form.
- **The first shown Host carries no name.** Every shown Host carries it, except the first shown Host in the Settings
  order. With one Host shown, no row carries a name. The Settings order is the same one that orders Home, so the card with
  no name is the one under the first Host.
- **VoiceOver and the menu are as they were.** While more than one Host is shown, each card and Session row of every
  shown Host, the first too, ends its accessibility label with ", on {Host name}", and its menu has the Host's name as
  the title of its first section. The drawn name is hidden from VoiceOver, as the label already says it.
- **The colour goes.** `colour` in Host records, the palette, the new-Host colour rule, the migration that gave old
  records a colour, the Colour row of the Host form and the bar in Settings are removed. An old record's `colour` key is
  ignored on read, and is gone from the file at the next save. A Host's row in Settings has the label of its name only.

## Consequences

- Two Hosts can no longer look alike by colour; a long name takes room that the title could use, so the name is cut
  with an ellipsis before the title is.
- A user who likes colour per Host has none. That is accepted: the name says the same with one meaning.
