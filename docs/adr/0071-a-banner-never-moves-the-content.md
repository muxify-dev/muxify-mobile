# A Banner never moves the content

Decided on 2026-12-13, in Gleb's answers D1 to D4 on the proposal "Notices never move the list or the tabs".

> Supersedes in part [ADR 0060](0060-a-screen-notice-has-a-kind-that-sets-how-it-shows.md), D14: a list no longer gets a top space as tall as the Banner, and `modules/content-margins` is gone. "Only a Blocker locks the content" stays.

ADR 0060 gave a list under a Banner a top space as tall as the Banner and an 8 pt gap. `NoticeLayer` passed that space through `useNoticeInset`, and four places added it: each SwiftUI list through `NoticeForm`, the Host Screen's tab control, the Title Sheet and the Logs page. So each Banner moved the content when it came and moved it back when it went. On the simulator, a Note moved the rows of the Logs page by 52 pt, and a Blocker moved the Host Screen's tab control by 71 pt. A tap aimed at a row then hit the row next to it. With the space set to 0, nothing moved.

## Decision

- **A Banner floats over the content on every screen (D1).** The content gets no top space, and no row, section header or tab control moves when a Banner comes or goes. The Terminal Screen and the Chat View already did this.
- **The Blocker follows the same rule (D2).** The content under it is dimmed and takes no touch, as before, and the user cannot swipe it away. The rule matters most when the Blocker goes: the user taps again at once.
- **The Banner sits right under the bar, also over the Host Screen's tab control (D3).** Under a Blocker the tab control takes no touch anyway. A Note goes after 4 s, and a Note or an Event goes on a swipe up, so the user can go on with the screen.
- **A new Banner lets touches through for its first 0.5 s (D4).** A tap in that time goes to the content under the Banner, which is where the finger was going. A Banner that changes in place, as a Wait that becomes a Blocker, is not new. `PASS_THROUGH_MS` in `src/components/notice-layer.tsx` holds the time.
- **The inset goes.** `InsetContext`, `useNoticeInset`, `NoticeForm`, `src/lib/content-margins.ts` and `modules/content-margins` are deleted. A screen uses the SwiftUI `Form` as it is.

## Considered Options

- **A slot that is always kept at the top.** Rejected: it costs about 71 pt on every screen also when no notice shows, and a Banner would have to fit one height.
- **The notice in the bar.** Rejected: the bar has room for one short line and one button, and the reason, ✕ and other controls would need a second place.
- **A float, with room to scroll the covered rows out.** Not taken now: the SwiftUI list would have to change its top margin and keep its scroll offset in the same frame, and that is not proven.
- **The Banner under the tab control.** Rejected by Gleb: over the tab control is acceptable.

## Consequences

- A Banner can cover the top rows while it shows: an Event until the user closes it, a Note for 4 s, a Wait until the wait ends.
- A tap on a Banner in its first 0.5 s goes to the content. A test that presses a Banner's control waits `PASS_THROUGH_MS` first.
- The e2e suite `e2e/notice-still.sh` proves that a row keeps its frame when a Note comes and goes, and that the tab control keeps its frame under a Blocker.
