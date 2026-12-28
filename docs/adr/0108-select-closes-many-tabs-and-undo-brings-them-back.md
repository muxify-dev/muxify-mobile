# Select closes many Tabs, and Undo brings them back

Decided on 2026-12-27, as decisions of the brief "One list of Browser Tabs on every machine".

> Builds on [ADR 0106](0106-an-edit-of-browser-tabs-waits-until-the-host-answers-it.md) and [ADR 0107](0107-a-page-on-the-phone-is-a-tab-of-its-window.md). Changes in part [ADR 0060](0060-a-screen-notice-has-a-kind-that-sets-how-it-shows.md): an Event can report a thing that was done, when the user can undo it.

A Window of a long Topic collects many Tabs. Close in the long-press menu takes one at a time, and a Tab closed by mistake was gone from every client.

## Decision

- **Select is in the header of the Tabs group.** During Select a tap on a row checks it and opens nothing, and the rows have no long-press menu. Select All and "Close 3 Tabs" are at the bottom of the sheet. Done, or a sheet that closes, ends it. A checked Tab that another client closes in the meantime leaves the count.
- **One Close is one entry of the Host's closed Tabs.** The phone makes the entry's id, so it can name the entry in a `reopen` before the Host answers. Tabs of two Windows are one edit and one entry for each Window, and one Undo brings all of them back.
- **Undo is a Banner in the sheet, "Closed 3 Tabs".** It is an Event: it stays until the user closes it, a newer Close replaces it, or the sheet closes. It has the neutral look, because nothing failed. A Close of one Tab has it too.
- **The Host brings the Tabs back, with their ids and places.** The phone sends only the entry's id. A Tab that was loaded on the phone is loaded there again, at its page and scroll, without its form text.
- **An Undo of a Close that still waits puts the rows back at once.** The two edits then go in order.
- **A Host without `reopen-tabs` has Select and Close, and no Undo.**
- **Close Page of the Web View has no Undo.** The sheet, which shows the Banner, is not open there.

## Considered Options

- **Ask before a Close of many Tabs.** Rejected: a question costs a tap each time, and Undo costs one only after a mistake.
- **Undo sends `open` for each page.** Rejected: the Tabs would get new ids and the last places, and another client would load each page again.
- **A Banner that goes after some seconds.** Rejected: an Event never goes on a timer (ADR 0060), and the user can need longer to see the mistake.
