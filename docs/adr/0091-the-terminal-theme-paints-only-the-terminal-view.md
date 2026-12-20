# The terminal Theme paints only the Terminal View; the chrome uses system colours

> **Changed by [ADR 0094](0094-the-chat-view-uses-system-colours.md):** the Chat View no longer takes the Theme. It uses system colours, as Messages does.

Decided on 2026-12-19, as decisions D4 and D12 of the native-drift planning page. It changes in part
[ADR 0018](0018-a-theme-for-each-appearance-reported-to-tmux.md) "A Theme for each Appearance, reported to tmux": the
rule that the app chrome takes its colours from the Theme in use. The rest of ADR 0018 stays.

## Problem

Under ADR 0018, the chrome took the light or dark of the Theme in use, and its colours were fixed hex palettes
(`AppPalettes`, `SheetPalettes`). The light palette copied the iOS grouped values. The dark palette was a navy from
remux (`#262b36`, `#363b47`), not the system dark grey. No file used a system colour, so Increase Contrast and the
elevated dark colours of a sheet did nothing. The reason in `app-theme.ts` was "a dark list wrapped around a light
terminal reads as two apps stitched together".

Gleb's note on D4: "the only way we will use the custom appearance is as a terminal view … so we'll have control of
app appearance and terminal view appearance with one of the themes applied".

## Decision

- **The Theme paints only the Terminal View**: the ghostty Surface, and the band behind the bar of the Terminal Screen,
  which must match the terminal under it. The Chat View also stays in the Theme until a later decision (D13) moves it.
  The Key Row keeps its own keyboard colours.
- **The chrome uses the iOS semantic colours**: Home, Settings and its pages, the route sheets, the sheets over the
  terminal, the Connection Screen, the Banners and the Web View. `CHROME` and `SHEET_COLOURS` in `app-theme.ts` are
  `PlatformColor` values (`systemGroupedBackground`, `secondarySystemGroupedBackground`, `separator`, `label`,
  `secondaryLabel`, `systemBlue`, `systemRed`, `systemGreen`, `tertiarySystemFill`, `systemBackground`). They are one
  set for both appearances. Each colour resolves in the appearance of the view that draws it, so a sheet gets the
  elevated dark colours, and Increase Contrast works.
- **One Appearance setting (System, Light, Dark) gives the app's light or dark** (D12 A). `resolveTheme` is as before:
  the Appearance picks the Light theme or the Dark theme. The window takes the Appearance
  (`Appearance.setColorScheme`), so React Native views resolve the system colours in it. Each SwiftUI Host still sets
  `environment('colorScheme', appearance)`, so SwiftUI resolves them in the same Appearance.
- **The Light theme and the Dark theme settings pick only the terminal's colours.** The kind is still part of the
  Theme (ADR 0018), so the terminal and the chrome are always the same kind.

## Considered Options

- **Keep the hex palettes (D4 A).** Rejected: the navy dark is the one place where the chrome does not look like iOS,
  and fixed values cannot follow Increase Contrast or the elevated colours of a sheet.
- **Chrome colours for each Theme.** Rejected: Gleb's note keeps the Theme for the terminal only. A chrome palette for
  each Theme is more hex to keep, and it moves the app further from the system look.
- **A second appearance setting for the terminal (D12 B).** Rejected: the Light theme and Dark theme pickers already
  give the terminal's look for each appearance, and a dark terminal in a light app would also need ADR 0018's "The
  kind is part of the Theme" to change.

## Consequences

- Light looks almost as before. Dark goes from navy to the system dark: a black grouped background on Home and
  Settings, and the elevated grey in sheets.
- A chrome colour has no hex value in JavaScript, so code cannot add an alpha to it. A view that needs a faint accent
  puts the colour on a layer with an opacity (the row on screen in the Edge Drawer).
- The current tile of the Window picker no longer has a blue fill. It keeps the accent edge and the accent title.
