# The choosers list the Phone Tabs from memory

Decided on 2026-12-15, after Gleb's report that a link he taps does not always show in the Destinations of the Grip.

> Changes in part [ADR 0056](0056-the-phone-keeps-its-phone-tabs-and-lists-them-first.md): the record and its lifetime stay, but the choosers no longer read it from the file.

Before this, the Edge Drawer and the Title Sheet read the Phone Tabs and the page titles from the records file each time one of them opened. The read came after the render that opened the chooser, so the rows of the pages came late. The read did not wait for the writes in the store's queue, so a Phone Tab that the Web View wrote a moment before could be missing, and it stayed missing until the next open. The Web View writes its Phone Tab when its screen mounts, and the screen's chooser read the file in the same commit, before that write.

## Decision

- **The store holds the phone's own pages in memory.** `pageRecords()` is the Phone Tabs and the page titles of every Host, from the records that the store last read or wrote. It is null until the first read. `subscribePageRecords` tells each change.
- **Only a write changes the copy.** Every write goes through the store's `save`, which updates the copy after the file. A read fills the copy only when it is still null, because a write that ran during the read is newer than what the read found. So the copy cannot disagree with the file.
- **A write that changes no page keeps the copy.** The copy changes only when its Phone Tabs or titles change, so a Place write does not render the choosers again.
- **The choosers render from the copy.** `useOpenPages` reads it with `useSyncExternalStore`. A chooser lists a Phone Tab in the render that opens it, and a page that opens or closes while a chooser is open changes its rows at once. The app reads its records before any Attach, so the copy is there when a chooser can open.

## Considered Options

- **Read the file again when a chooser opens, after the queued writes.** Rejected: the rows still come one render late, and a page that opens while the chooser is open does not show.
- **A separate list of Phone Tabs in a React context, beside the store.** Rejected: the Listing prune and the delete of a Host write the records in the store too, so two places would hold the Phone Tabs and could disagree.
- **Keep all the records in memory.** Rejected: only the choosers must render without a read. The rest of the records stay read from the file each time.
