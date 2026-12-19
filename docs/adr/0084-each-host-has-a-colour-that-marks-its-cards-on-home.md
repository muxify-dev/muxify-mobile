# Each Host has a colour that marks its cards on Home

> **Status: superseded by [ADR 0086](0086-a-hosts-name-marks-its-cards-on-home-not-a-colour.md).** The colour is gone; the name replaces it.

Decided on 2026-12-19, as step 6b of the Task "One list of Topics across Hosts" (decision D8). It builds on
[ADR 0082](0082-home-shows-one-list-of-the-topics-of-every-host.md), which took the Host headers off the Board view.

## Problem

Home's Board view has no Host headers, so the user cannot tell at a glance which Host a card belongs to.

## Decision

- **A Host colour is one of eight names**, the iOS system colours, in this order: blue, orange, green, purple, pink, teal,
  yellow, red (`HOST_COLOURS`, `src/domain/host-colour.ts`). The app draws them with the system's light and dark values
  (`src/constants/host-colours.ts`).
- **A colour is stored, so it never moves by itself.** When a Host is added, the store gives it the first palette colour
  that no other Host has (`colourForNewHost`); when all eight are taken, the least used one, the first of them, so the
  palette cycles. The colour is in the Host record (`Host.colour`, `src/storage/records.ts`) and is required. It changes
  only when the user picks another in the Host form.
- **A record migration** gives each Host saved before this a colour once, in the Settings order, skipping the colours
  already stored (`withColours`), and saves it with the first read. A name outside the palette reads as missing and gets
  a colour the same way.
- **Where it shows.** A bar in the left gutter of each card row (Topic and Board Session) and each Session row, of the Board
  view, of No Topic and of the Sessions view; a short bar before the text of a Host's strip line; and a bar next to the Host's
  name in Settings. The gutter is as wide as the row's own padding, so a mark moves no text and no row changes height. The bar was chosen over a dot, on the iPhone, as the calmer mark. The
  Bench row and the No Topic row have none.
- **One Host on: no marks on Home.** Marks show only when more than one Host is shown (enabled and not hidden). The Colour
  row of the Host form always shows.
- **Settings:** the Host form has a Colour row, a menu of the eight names with the current one checked.
- **The Host is named.** While more than one Host is shown, the long-press menu of a card or of a Session row has the
  Host's name as the title of its first section, and its accessibility label ends with ", on {Host name}". A Host's row in
  Settings has the colour in its label, as "Dev Host, blue".

## Consequences

- Reordering or removing Hosts, or a pick on one Host, changes no other Host's colour.
- Two Hosts can share a colour: when all eight are taken, or when the user picks one that another Host has.
- A Host that is off, hidden or unreachable still counts when a colour is given, and a Host that is on but unreachable
  still counts as on, so its marks show.
