# Go to from another screen is its own sheet

Decided on 2026-12-06. It changes [ADR 0024](0024-the-host-screen-has-the-macs-two-views-and-go-to.md) and [ADR 0042](0042-the-grip-is-a-round-button-whose-hold-opens-a-fan-of-grip-actions.md) where they say that Go to from the Terminal Screen or the Web View goes to the Host Screen.

The Terminal Screen and the Web View have no Go to field. ⌘P and the Go to Grip action asked the Host Screen for it: the screen went back to the Host Screen, and the Host Screen put the keys in its bar field when the pop ended. The user saw the Host Screen, then Go to. The step cost a pop, a wait for `transitionEnd` and a second focus of the field, and a Cancel pushed the screen back again.

## Decision

- **Go to from another screen is the `go-to` route, a sheet over that screen.** It is a `formSheet` at full height, as New Topic is, because the list stands above the keyboard. It has its own field, which has the keys at once. The Host Screen is not on the stack between.
- **One Go to, two fields.** `useGoTo` (`src/hooks/use-go-to.ts`) holds the state, the ranked rows and the picks. `GoToRows` draws them. The Host Screen's bar field and the sheet's field each send the hook their focus, text and Return. The rows, the List Keys (↑, ↓, ↩, ⌘↩, Esc), the Tag lists and the Host Writes are the same code. The Host Screen's own Go to does not change.
- **Cancel and Escape are `router.back()`.** The sheet pops, and the screen under it was never left: the Terminal Screen keeps its Attach and the Web View keeps its Live Page ([ADR 0033](0033-a-live-page-outlives-its-web-view.md)).
- **A pick ends on one screen, with no sheet left.** The sheet is above the screen that asked for it, and a Terminal Screen or a Web View stands in the place of the Terminal Screen, so a pick must not stack a second one. A Session with no Tab, over the Terminal Screen, is `dismissTo('/terminal')`. Any other pick dismisses the sheet and replaces the screen under it: with the Terminal Screen when there is no Tab, and with the Web View of the Place's Tab when there is one. This is what the Title Sheet's pick does on those screens. One Back from the result goes to the Host Screen.
- **The old path is gone.** `requestGoTo`, `takeGoToRequest`, `GoToReturn`, the Host Screen's `goToFrom`, `cancelGoTo` and the `transitionEnd` focus do not exist.

## Considered Options

- **Keep the Host Screen step, and make it faster.** Rejected: the user still sees a screen that the user did not ask for, and the field still waits for a pop.
- **A Go to in the Title Sheet or in each screen.** Rejected: two more copies of the rows, picks and List Keys.
- **Show the Host Screen's bar over the Terminal Screen.** Rejected: the bar is the Host Screen's navigation bar, and cannot move to another screen.

## Consequences

- A screen that wants Go to pushes `/go-to` with its `hostId`. It sends nothing else.
- The stack after a pick is the same as after a pick on the Host Screen: Host Screen, then the Terminal Screen or the Web View.
- A Topic with no Session opens Add a Session over the Go to sheet. Its `dismissTo('/terminal')` goes to a Terminal Screen under the sheet. Over a Web View it pushes a Terminal Screen above the page. This is how Add a Session behaves over a Web View today.
