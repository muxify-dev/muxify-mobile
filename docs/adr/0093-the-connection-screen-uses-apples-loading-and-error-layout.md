# The Connection Screen uses Apple's loading and error layout

Decided on 2026-12-19, as decision D11 (B) of the native-drift planning page. It keeps the Wait, the Blocker and the
Banner of [ADR 0060](0060-a-screen-notice-has-a-kind-that-sets-how-it-shows.md) as they are.

## Problem

The Connection Screen had a left-aligned 28 pt title, the steps, the failure in red and the buttons under them. The Web
View's failed page had red text and a hand-drawn "Try again". Neither looks like an iOS loading or error screen.

## Decision

- **Everything is centred, in text styles.** `UnavailableView` (`src/components/unavailable-view.tsx`) builds the
  look of `ContentUnavailableView` from a SwiftUI stack, because the `@expo/ui` view takes only strings and the
  screen needs its steps and buttons under the words.
- **A wait** has a `ProgressView` above the title, the Session and Host under it, and every step: the ones done ticked,
  the current one marked, the later ones grey. Go Home stays at the bottom of the screen.
- **A failure** has a symbol for its kind of Stop above the failure's title, the reason in the secondary colour (not
  red), the steps up to the one that failed, and then the buttons, the first one prominent glass. The failure's title
  takes the place of "Connecting" or "Trying to reconnect", which no longer says what the screen shows.
- **The Web View's failed page** has the same layout: a warning symbol, "Could not open the page", the address, the
  reason and a Try again button.

## Considered Options

- **Keep the layout and only change the text styles (D11 A).** Rejected: the screen stays unlike any iOS screen.
- **A wait shows only the current step (D11 C).** Rejected: it hides the progress that the step list shows now.
