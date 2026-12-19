# A Host's state shows on its cards and in the bar, not in a row of the list

Decided on 2026-12-19, after the user used the release build with two Hosts: "each time I see it the UI jumps, and I
don't necessarily like that. Ideally, all that should happen in the background and we should show the state in topics
instead." This is decision W1 of the planning page. It supersedes the strip line of
[ADR 0082](0082-home-shows-one-list-of-the-topics-of-every-host.md) and the part of
[ADR 0083](0083-order-changes-wait-behind-show-when-they-move-a-row-on-screen.md) that lets the strip line move the
list.

## Problem

The strip line ("Could not reach X · Try again", "Not updated", "Installing Muxify…", and "Moving …") was the first row
of the list. When it came or went, every row under it moved by 36 pt. The Touch hold only delayed that move until the
finger lifted. A Host that was reading, or an old Host that was installing, had no card to say it, so the line was its only
sign.

## Decision

- **No row of the list says a Host's state.** The strip line, and every other row that a Host's state adds or removes,
  is removed, in the Board view and in the Sessions view, on iPhone and iPad. The old-Host block at the end of the list
  moves no row above it and stays.
- **The Host's cards carry its state.** A Host Problem dims its cards (as before) and a state glyph replaces the kind
  icon in the fixed 24 pt icon frame, where a busy card's spinner already goes: `exclamationmark.triangle.fill` for a
  Host Problem or a failed read, `clock.badge.exclamationmark` for a Listing that is not updated (not dimmed: its
  content still works). The card's long-press menu begins with a section that says the state and has Try again. A tap
  on a dimmed card still tries again and then opens the card.
- **Work shows on no card.** A read, an update, an install and a try are short: they show only in the status button,
  and only after 0.5 s (the Wait rule of [ADR 0060](0060-a-screen-notice-has-a-kind-that-sets-how-it-shows.md)), so a quick answer
  shows nothing. Until that, a Host that was lost keeps its state.
- **One status button in the bar**, left of ⋯, shown only while some Host is not live or works. Its glyph is the
  worst state of any Host. Its menu has one item for each such Host, with the Host's words and Try again: "Could not
  reach Hetzner · Try again", "Hetzner · Not updated · 3 min · Try again", "Hetzner · Installing Muxify…". A Host with
  no card on screen (it never answered, or it is an old Host) shows in this button only. A bar item that comes or goes
  moves no row.
- **"Moving …" goes to the bar's title** while a card moves ("Moving Billing API"). Cancel Move stays in the bar in
  place of ⋯ ([ADR 0082](0082-home-shows-one-list-of-the-topics-of-every-host.md)).
- **The Touch hold has no line slot.** `describe` of a row no longer says whether it is the line, and the order wait
  no longer leaves such a row out. A glyph is content, not order: it shows at once and no row changes size.

## Consequences

- No row moves when a Host is lost, comes back, installs or updates. The order wait (ADR 0083) now sees only the
  changes that Hosts make to their own cards.
- The user must open the bar menu or long-press a card to read the words of a state. The glyph says only that a Host
  needs a look.
- The Host's name still marks its cards ([ADR 0086](0086-a-hosts-name-marks-its-cards-on-home-not-a-colour.md)); the
  menu section for a state names the Host in its title while more than one Host shows.
