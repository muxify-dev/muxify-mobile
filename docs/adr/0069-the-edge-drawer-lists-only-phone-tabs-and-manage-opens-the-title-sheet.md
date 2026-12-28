# The Edge Drawer lists only Phone Tabs, and Manage opens the Title Sheet

> **Status: changed in part by [ADR 0107](0107-a-page-on-the-phone-is-a-tab-of-its-window.md):** the drawer lists the Tabs that are loaded on the phone, and up to two others.

Decided on 2026-12-08, in Gleb's answer D5 and section 7 of the phone-and-mac-tabs proposal.

> **Status: superseded in part by [ADR 0079](0079-the-edge-drawer-shows-two-mac-tabs-and-all-tabs.md):** the drawer lists up to two Mac Tabs of the Window on screen, and its last row is All tabs, not Manage.

> Changes in part [ADR 0050](0050-the-phone-takes-browser-tabs-from-the-push.md): the Edge Drawer no longer shows pushed Tabs or reads `browser_tabs`. The Title Sheet still does. Changes in part [ADR 0056](0056-the-phone-keeps-its-phone-tabs-and-lists-them-first.md): the drawer lists the Phone Tabs of each Window only, with no Mac Tabs after them.

The Edge Drawer is the quick switch by the Grip. Before this, it listed the pages of each Window under that Window: the phone's pages, then the Mac's other Browser Tabs. A Window with many Mac Tabs pushed its Panes and Windows out of reach, and Gleb found the Panes and the pages hard to tell apart: only a small symbol was different.

## Decision

- **The drawer lists the Phone Tabs of each Window, and no Mac Tab.** Every row it has is on the phone when it opens, so it reads nothing from the Host and waits for no push. The Mac's Tabs are in the Title Sheet, under Opened on Mac.
- **A Window's pages sit after its Panes, in a block with a light fill (D5 b).** Each page row has the SF Symbol `iphone` in place of the globe. The drawer's order stays, so a page's place shows its Window.
- **Manage is the last row.** It is in the attached Session's card, by the Grip and the finger, with the symbol `gearshape`. A lift on it, or a tap, closes the drawer and opens the Title Sheet over the screen, where Close and the Mac's Tabs are. Manage is no Destination: it goes to no place.

## Considered Options

- **One "Phone tabs" section at the bottom, above Manage (D5 a).** Rejected: the pages then sit apart from their Windows, and a row of another Window must name it.
- **Keep the Mac's Tabs in the drawer.** Rejected: the drawer is for the places you go to often. A Mac Tab is one step further now, Manage, then Opened on Mac.

## Consequences

- With a Host CLI that does not push Tabs, the drawer opens with no read: it is the same on every Host.
- A Mac Tab that the phone never opened is not in the drawer. A pick of it in the Title Sheet makes it a Phone Tab (ADR 0068), and from then on it is in the drawer.
