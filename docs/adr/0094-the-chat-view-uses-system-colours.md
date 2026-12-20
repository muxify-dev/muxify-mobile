# The Chat View uses system colours, as Messages does

Decided on 2026-12-19, as decisions D13 (B) and D9 (B) of the native-drift planning page. It changes in part
[ADR 0091](0091-the-terminal-theme-paints-only-the-terminal-view.md): the rule that the Chat View stays in the Theme
"until a later decision (D13) moves it". It also changes in part
[ADR 0045](0045-the-chat-view-takes-the-surfaces-place-and-a-header-icon-switches-it.md): the Chat View takes the
Surface's place, but not the Surface's colours. The rest of both ADRs stays.

## Problem

The Chat View painted its background, its rows, its Approval cards and its empty and start states in the Theme's
terminal colours. Gleb's note on D4 puts the Theme in the Terminal View only. The Chat View is the app's own list, not
terminal output, so a Solarized Theme made a beige chat, and the user's bubble was the Theme's grey at 25 %.

## Decision

- **The Chat View uses the iOS semantic colours.** `CHAT_COLOURS` in `app-theme.ts`: `systemBackground` behind the
  rows, `label` and `secondaryLabel` for the text, `systemBlue` as the accent, `secondarySystemBackground` for a card,
  `tertiarySystemFill` behind code and behind a button that is not the main one, `separator` for the lines,
  `systemGray` for what the native list draws at a low opacity, and `systemRed`. They are `PlatformColor` values, one
  set for both appearances, as in ADR 0091. The native list (`modules/chat-list`) gets them as `UIColor` props.
  The sub-agent's screen uses them too.
- **The band follows ADR 0092's rule: it matches what is under it.** While the Chat View shows, the Terminal Screen
  paints its band in `systemBackground`, with the title in `label` and `secondaryLabel`. In the Terminal View it is
  the Theme's background as before. The screen behind the docked Composer takes the same colour. The sub-agent's
  screen has the same band in `systemBackground`.
- **The empty state is a `ContentUnavailableView`** ("Nothing said yet"), and **the start state is a `ProgressView`**
  with the start line as its label. Past the slow start, a system glass button "Show terminal" comes under it.
- **The user's bubble is the accent colour with white text** (D9 B), as in Messages. Its links are white with a
  line under them, its inline code sits on a white tint, and its Show all is white. A Pending Message keeps its lower
  opacity (ADR 0048).

## Considered Options

- **Keep the Theme in the Chat View (D13 A).** A switch between the two views then keeps the same background.
  Rejected: the Theme is for the Terminal View only, and a chat in a terminal's colours is the one list in the app
  that does not look like iOS.
- **The clear glass bar over the Chat View, with the rows scrolling under it, as on the list screens.** With system
  colours under the bar, nothing would blend during a Back Swipe. Rejected for now: the Terminal Screen has one bar for
  both views and the Terminal View needs the band, and the native list starts below the band. Rows under the bar
  need the list to take the bar's height as a top inset, a change of `modules/chat-list`.
  [ADR 0097](0097-the-chat-view-scrolls-under-the-glass-bar.md) takes this option later.
- **Resolved hex values for each appearance in place of `PlatformColor`.** JavaScript could then add an alpha.
  Rejected: fixed values cannot follow Increase Contrast, as ADR 0091 says.

## Consequences

- A switch from the Terminal View to the Chat View changes the background, from the Theme's to white or black. The
  switch is a change of view, so the change of colour shows it.
- A system colour has no hex value in JavaScript. The Approval card's tinted fills from the Theme are gone: the card
  is `secondarySystemBackground` with an accent edge, and its main button is filled with the accent and white text.
- The accent bubble needs a change in `modules/chat-list`, which a native build must ship: `RowPalette` gets an accent,
  and `ChatRowLook.bubble` fills with it and draws its text in white.
