# A page on the phone is a Tab of its Window

Decided on 2026-12-27, as decisions of the brief "One list of Browser Tabs on every machine".

> Replaces [ADR 0068](0068-the-title-sheet-lists-phone-tabs-and-opened-on-mac-apart.md), except its points on the match key and on the titles that the phone sees. Changes in part [ADR 0056](0056-the-phone-keeps-its-phone-tabs-and-lists-them-first.md) (the lifetime of a Phone Tab), [ADR 0069](0069-the-edge-drawer-lists-only-phone-tabs-and-manage-opens-the-title-sheet.md) and [ADR 0079](0079-the-edge-drawer-shows-two-mac-tabs-and-all-tabs.md) (which Tabs the drawer lists and what it calls them). It builds on [ADR 0106](0106-an-edit-of-browser-tabs-waits-until-the-host-answers-it.md).

The phone and the Mac each had a list of pages. A page opened on the phone was not on the Mac, and a close on one side left the page on the other. The user had to close each page two times.

## Decision

- **A Window has one list of Tabs, on every client.** A link that the user opens on the phone becomes the last Tab of its Window. The Browser on the Mac still shows the Tab it showed, and takes no focus. A close on another client removes the Phone Tab record. A hidden page goes at once. A visible page keeps its form until the user leaves.
- **Open again keeps the same Live Page.** The title says “Closed · Open again”. A tap opens a Tab at the address on screen. The phone keeps the page even if the Host refuses the request. Close Page on this phone still releases the page at once.
- **A Phone Tab is only what the phone knows of a loaded Tab.** Its record keeps the page, the scroll and the title, and the id of the Tab. The id is null until the Window has the Tab.
- **The phone compares, and keeps no list of work.** `tab-sync.ts` compares the records with the pushed Tabs at each push, edit and change of a record. A record with no id takes the Tab with the same match key, or sends one `open` with the page it shows now. A record whose Tab the Window has no more goes, unless the push is older than the record. So the pages of an older build, and a page that an app restart left unsent, need no path of their own.
- **When two Phone Tabs become one Tab, the one that takes the id stays,** with its scroll, and the older record goes.
- **A link followed on the phone moves the Tab.** The phone sends the last page and title 300 ms after the last change. A move by another client does not change the page that is loaded on the phone: the user can be in the middle of a form. A page that did not load follows the Tab to its new address.
- **When the Host refuses a page, the page stays open on the phone,** and a Banner gives the reason. The phone does not send it again.
- **The Title Sheet has one group, "Tabs".** It lists every Tab of the Window on screen in the Browser's order, and then the Tabs of the other Windows that are loaded on the phone. A loaded one says "on this phone". Close is in the long-press menu. A row has no swipe action.
- **The Edge Drawer lists the loaded Tabs under their Windows,** and up to two others of the Window on screen above All tabs.
- **On a Host with an older Muxify CLI the phone sends nothing.** Its pages stay its own, and a Tab that is not on the phone has no Close.

## Considered Options

- **Keep the two lists, and close on both.** Rejected: a page opened on the phone would still not be on the Mac.
- **Load on the phone each page that another client opens.** Rejected: a page costs memory and network, and most of them are never read on the phone.
- **Follow a move of another client on the loaded page.** Rejected: it would take the text out of a form that the user fills in on the phone.
- **A stored list of opens to send.** Rejected: it can differ from the records after an app restart, and a compare gives the same result.
