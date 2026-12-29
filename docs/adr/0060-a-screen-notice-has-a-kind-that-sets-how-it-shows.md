# A Screen Notice has a kind that sets how it shows

> Superseded in part by [ADR 0071 A Banner never moves the content](0071-a-banner-never-moves-the-content.md): D14 no longer gives a list a top space, and `modules/content-margins` is gone.

> Amended on 2026-12-29 (D14). A Screen Notice never locks or dims the content. The Attach decides which actions can reach a Pane.

> Amended on 2026-12-22 (bad-connection work, PR 10, D7): a lost link is a Wait, not a Blocker, and the content under it stays usable. See "Amended: a lost link" below.

Decided on 2026-12-07. It changes [ADR 0026](0026-one-host-problem-per-host.md), where it rejects one Banner for every screen and puts the Host Problem in a row of the Host Screen, and [ADR 0040](0040-a-host-read-shows-that-it-runs-from-the-tap.md), where the progress line of a Host Read shows at once.

The app tells the user about a wait or a problem in many forms: the Terminal's Banner and its card in the middle, rows in the status section of the Host Screen, a row at the top of each sheet form, lines in the Chat View, the Title Sheet's notice, and system Alerts for failures. Each screen chose the form, the place and the controls itself. So the same Host Problem looked different on each screen, a failure needed a tap on OK to go, and a rule such as "the content under a failure takes no touch" lived only in the Terminal.

## Decision

The user chose the kinds, their place, their timing and what the content under them can do on the proposal page (decisions D6 to D14).

- **Each Screen Notice has a kind: Wait, Blocker, Event, Note or Pointer.** The kind sets the form, the place, how long it stays and the controls. A screen picks the kind. It does not pick the rest.
- **A failure is a Blocker only over content that needs the failed source.** When the content under the layer works without it, the failure is an Event with Try again and ✕. A failed Topics read is a Blocker on the Topics tab and an Event on the Sessions tab; a failed page of older Chat Entries is an Event.
- **The Host Screen's "Updating…" is a Wait, and "Not updated · <age>" is an Event** with the reason, Try again and ✕, because the old list under it still works. (Amended 8 Dec 2026: the proposal had kept both as rows of the status section.)
- **A sheet is its own screen.** A modal sheet draws over the layer under it, so the Title Sheet has its own `NoticeLayer` inside its content. The screen under it draws nothing for the sheet.
- **The layer owns when a Wait began.** A source gives a Wait a key and a title. `NoticeLayer` keeps the first time it saw each key, and counts the 0.5 s from it.
- **A Banner at the top for every kind but the Pointer (D6).** A Pointer is a Pill at the bottom.
- **One Banner at a time (D10):** Blocker, then Event, then Wait, then Note; the newest in one kind.
- **A Wait shows after 0.5 s (D7).** A quick answer shows nothing. A Banner already on screen changes at once, so Try again still answers in the render of the tap. A Host Read's `isPending` stays true at once.
- **A Blocker cannot be closed (D12).** It holds the fix, and it goes when the fault clears.
- **An Event stays until the user closes it (D9),** with ✕, a swipe up or an action that closes it. It replaces a failure Alert.
- **A Note goes after 4 s or on a swipe up (D11).**
- **A Screen Notice never locks or dims the content (D14).** The user can read, scroll and go Home even when the Host key changes. The Attach refuses input to the Pane until the user accepts the key. During a Session switch it also refuses picks and scrolls that would go to the wrong Pane.
- **The Terminal shows a Blocker at the top for a failure (D13).** The Connection Screen stays.
- **One component draws it.** `NoticeLayer` (`src/components/notice-layer.tsx`) gets the candidate notices of a screen, picks one, times it with the Clock, and draws it. `src/domain/screen-notice.ts` holds the `ScreenNotice` type, the pick and the timing. A lint lets no other file import the Banner, except the Approval bar, and only screens in `src/app`, the Title Sheet and the whole-entry sheet import `NoticeLayer`.
- **A source keeps its own state.** A Host Read, a Host Write, the Host Problem and the Cover each stay the owner of their state, as ADR 0020, 0026 and 0040 say. A screen turns their state into candidates with one helper per source.
- **The top space of a SwiftUI list comes from a local module.** Expo v57 has no `contentMargins` modifier, so `modules/content-margins` adds one with `ViewModifierRegistry`.

## Amended: a lost link (D7, R10)

- **A link that the Link Watch tries again is a Wait.** `suspect` shows nothing for the Grace Time. `down` shows
  "Reconnecting to <Host>" with Try now. Neither dims or locks anything. Only a Link that is `refused` (a refused
  Identity, a changed host key, no tmux, an ended Session) is a Blocker.
- **While the link is lost you can read, scroll, go back and type.** Typing's `keyFlow` is `wait` for a link that is
  tried again: the keyboard, the Key Row, a paste and the Composer's text go on, and the keys wait in their Lane. A Chat
  Say waits in the say Lane of the Host's Outbox and goes with its Request id when a try works. What needs an answer from
  tmux at once, a split or a New Window, stays off until Typing is open. A Host Write still goes to the
  Host and says why when it cannot.
- **The Title Sheet shows the Link Watch's Wait, with Try now, for a Host Problem that a retry can mend.** Its own
  Blocker is for a refusal of the Host. A Topic read that met the lost link says nothing: the Wait stands for it.
- **A key that waits shows the Wait at once**, inside the Grace Time, as any action that waits does.

## Considered Options

- **A global notice store that each source writes to.** Rejected: each notice would have two owners, and each screen would have to clear the state that it left in the store.
- **Each screen decides what the content under a notice can do.** Rejected: the user learns a new rule on each screen, which is the problem that this change solves.
- **Lock the screen if an action could reach the wrong Pane.** This also stops local actions such as reading older text. The Attach can refuse the unsafe action itself.
- **A Wait at once, as ADR 0040 says.** Rejected for the Banner: every keystroke in Go to slid a Banner in and out.
- **An Event that goes after some seconds, as a toast.** Rejected: the user can miss a failure that goes by itself.
- **Errors at the bottom, near the thumb.** Rejected: the bottom has the Key Row, the Composer and the keyboard. Only a Pointer, which points down to new content, stays there.

## Consequences

- A new screen gets the form and timing from the kind. The layer has no control to lock the screen.
- The Host Problem is a Blocker Banner on the Host Screen and on the Title Sheet, not a row. ADR 0026's one presenter for each screen stays.
- `HostReadRow`, `HostWriteRow` and the Cover's `Notice` type are gone.
- Failure Alerts become Events and Notes. An Alert asks a question only.
- A screen can still give the wrong kind, such as a Host Problem as an Event. The helpers make the common cases right, and review checks the rest.

## Amended on 2026-12-29. A Window or Pane pick can wait

A Window or Pane pick on a lost link leaves the current Pane in place.
The Attach keeps one pick by tmux ID, outside the Outbox. A direction key
uses the last Layout. A newer pick replaces the old one. Cancel or leaving
the screen clears it.

The second line of the Header shows the waiting pick in amber. A tap on
that line cancels it. The first line still opens the Title Sheet. When
the link comes back, the Attach checks the server PID and the fresh
Topology before it selects a Window or Pane. If the target closed, the
second line says so in red. A changed Host key clears the pick.
