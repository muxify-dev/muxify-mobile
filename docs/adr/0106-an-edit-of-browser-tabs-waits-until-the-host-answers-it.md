# An edit of Browser Tabs waits until the Host answers it

Decided on 2026-12-27, as decisions of the brief "One list of Browser Tabs on every machine".

> Changes in part [ADR 0068](0068-the-title-sheet-lists-phone-tabs-and-opened-on-mac-apart.md): the point "Opened on Mac rows have no Close". It adds a kind of Change to [ADR 0098](0098-every-change-to-the-host-waits-in-one-outbox.md).

A page opened on the Mac stayed in the Title Sheet until someone closed it on the Mac. Desktop Muxify now gives each Browser Tab an id, and its Host Server takes edits that name Tabs by id (its ADR 0148).

## Decision

- **Close is in the long-press menu of an Opened on Mac row.** It closes the Tab for every client of the Host. A row that stands for two Tabs of one page closes both. The row has no swipe action. A Host that gives its Tabs no id has no Close.
- **The phone sends an edit, not a list.** `edit_tabs` names the Tabs to close, so it does not undo what another client did in the meantime.
- **An edit of Tabs is its own kind of Change, `edit-tabs`, with its own rule.** The rule is `EditLane` of the Swift that the phone shares with desktop Muxify, and `edit-lane.ts` says when an edit goes again. Its Target is the Window, and the edits of one Window go in order. An edit has a Request id and names its Tabs by id, so a second send has no second effect. That is why it is never in doubt. With no answer it waits, and it goes again when the link comes back, or after 1 s, doubled up to 30 s, for 10 sends. After those, only a link that comes back sends it. The Host's refusal ends it.
- **The phone shows its own edit at once.** The list on screen is the pushed list with the waiting edits on top. After the answer, the answer's list stands until a push has its revision, for 10 s at most. An edit with no answer after 1 s shows as "1 change waits for <Host>" above the Tabs. A refused edit takes its row back and shows the Host's reason.

## Considered Options

- **The write Lane.** Rejected: it sends again one time and then says that the write is in doubt. The user would have to check a Close by hand after a short loss of the link.
- **The say Lane.** Rejected: a second Say can start a second turn of the Agent, so its rule stops after two sends. An edit has no such risk.
- **Keep the edits on disk.** Rejected: no Change of the Outbox survives an app restart, and an old Close that runs a day later surprises the user.
