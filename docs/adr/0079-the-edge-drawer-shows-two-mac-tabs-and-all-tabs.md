# The Edge Drawer shows up to two Mac Tabs, and All tabs opens the Title Sheet at Phone tabs

> **Status: changed in part by [ADR 0107](0107-a-page-on-the-phone-is-a-tab-of-its-window.md):** the drawer lists the Tabs that are loaded on the phone, and up to two others.

Decided on 2026-12-17, in Gleb's answers D1 to D6 of the destinations-mac-links proposal.

> Changes in part [ADR 0069](0069-the-edge-drawer-lists-only-phone-tabs-and-manage-opens-the-title-sheet.md): the drawer lists up to two Mac Tabs of the Window on screen, and its last row is All tabs, not Manage. The Phone Tabs under each Window, the block with a light fill and the drawer's lack of a read stay. [ADR 0068](0068-the-title-sheet-lists-phone-tabs-and-opened-on-mac-apart.md), [ADR 0050](0050-the-phone-takes-browser-tabs-from-the-push.md) and [ADR 0075](0075-the-choosers-list-phone-tabs-from-memory.md) stay as they are, and the Mac rows obey them.

With no Mac Tab in the drawer, a page open on the Mac took three steps: open the drawer, pick Manage, pick the page in Opened on Mac. When only a few pages are open on the Mac, that is the common case, and "Manage" did not say what it opens.

## Decision

- **The drawer lists up to two Mac Tabs of the Window on screen, right above its last row,** in the attached Session's card, by the finger. They are the Window's `macPages`: Browser Tabs that are no Phone Tab, one per match key (ADR 0068). The Tab that the Mac's Browser shows comes first, then the Browser's order.
- **A Mac row has the symbol `laptopcomputer`, the page's title, and "on Mac · <host>" as its second line.** It is no Destination of a place: a pick opens its page as a Phone Tab of the Window on screen, as a pick in Opened on Mac does (ADR 0068). The next time the drawer opens, the page is a phone row under its Window, and the next Mac Tab is in the Mac rows.
- **The Mac rows come from the push only.** The drawer reads nothing from the Host and waits for no push (ADR 0050, ADR 0075). A Host CLI that pushes no Tabs gives no Mac row.
- **The last row is All tabs,** with the symbol `square.on.square`. When the drawer hides Mac Tabs, its second line is "N more on Mac". A pick closes the drawer and opens the Title Sheet scrolled to Phone tabs, so both groups are in view. The Header title still opens the sheet at its top.

## Considered Options

- **Keep Manage and the drawer with no Mac Tab (ADR 0069).** Rejected: the Mac's pages stay three steps away, and the name says nothing of what it opens.
- **The name "More…", "All pages" or "Title Sheet".** Rejected: "All tabs" says where the rest of the links are, and its count says when the extra pick is worth it.
- **Open the sheet at its top.** Kept only as the fallback when the sheet's native list cannot start at a section.

## Why the three reasons of ADR 0069 do not stop this

- **A Window with many Mac Tabs pushed its Panes and Windows out of reach.** A limit of two Mac rows, at one fixed place, keeps that fixed.
- **The Panes and the pages were hard to tell apart.** A Mac row has `laptopcomputer`, says "on Mac" on its second line, and sits apart from the Panes, after every Window.
- **The drawer is for the places you go to often.** Only the Tab that the Mac shows and one more come in, and a page you pick leaves the Mac rows.

## Consequences

- A Window on screen with three or more Mac Tabs has two rows and "N more on Mac"; the rest are in the Title Sheet, under Opened on Mac.
- The drawer's last row is still in the attached Session's card, so a straight slide still does not reach it or the Mac rows above it.
