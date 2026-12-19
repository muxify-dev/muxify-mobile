# Each Host has a colour that marks its cards on Home

Decided on 2026-12-19, as step 6b of the Task "One list of Topics across Hosts" (decision D8). It builds on
[ADR 0082](0082-home-shows-one-list-of-the-topics-of-every-host.md), which took the Host headers off the Board view.

## Problem

Home's Board view has no Host headers, so the user cannot tell at a glance which Host a card belongs to.

## Decision

- **A Host colour is one of eight names**, the iOS system colours, in this order: blue, orange, green, purple, pink, teal,
  yellow, red (`HOST_COLOURS`, `src/domain/host-colour.ts`). The app draws them with the system's light and dark values
  (`src/constants/host-colours.ts`).
- **The default is computed, not stored.** `hostColours` gives each Host with no pick the first colour that no other Host
  on the device has, in the Settings order. When all eight are taken, it gives the least used colour, the first of them,
  so the palette cycles. A removed Host frees its colour. A default can change when the Hosts change, until the user picks.
- **A pick is stored in the Host record** (`Host.colour`, `src/storage/records.ts`). The Host form saves it only when the
  user picks one, and an edit of the other fields keeps it. A record with a name outside the palette reads as no pick.
- **Where it shows.** A bar in the left gutter of each card row (Topic and Board Session) and each Session row, of the Board
  view, of No Topic and of the Sessions view; a short bar before the text of a Host's strip line; and a bar next to the Host's
  name in Settings. The gutter is as wide as the row's own padding, so a mark moves no text and no row changes height. The bar was chosen over a dot, on the iPhone, as the calmer mark. The
  Bench row and the No Topic row have none.
- **One Host on: no marks on Home.** Marks show only when more than one Host is shown (enabled and not hidden). The Colour
  row of the Host form always shows.
- **Settings:** the Host form has a Colour row, a menu of the eight names with the current one checked.
- **The Host is named.** While more than one Host is shown, the long-press menu of a card has the Host's name as the title
  of its first section, and the card's accessibility label ends with ", on {Host name}".

## Consequences

- A Host with no pick can change colour when a Host is added before it, removed, or moved in the Settings order. A pick
  never changes.
- A Host that is off or hidden still counts when a default is computed, so a Host keeps its colour while it is hidden.
