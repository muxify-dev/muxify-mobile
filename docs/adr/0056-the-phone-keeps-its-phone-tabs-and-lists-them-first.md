# The phone keeps its Phone Tabs on disk and lists the pages open on the phone first

> **Status: changed in part by [ADR 0068](0068-the-title-sheet-lists-phone-tabs-and-opened-on-mac-apart.md).**
> The groups, the one-row rule, the marks, the "no title" point and the
> "Window on screen only" point no longer apply. The record, its lifetime and
> its prune still apply.
> The lifetime changed again: a close of the Tab on any client ends a Phone Tab ([ADR 0107](0107-a-page-on-the-phone-is-a-tab-of-its-window.md)).

Decided on 2026-12-05, in Gleb's answers D2, D3, D5 and D9 of the open-links-on-phone work. It finishes [ADR 0055](0055-a-tap-on-a-link-opens-a-phone-tab.md), which left the Phone Tabs and their rows "not stored yet".

Before this, a Phone Tab was a Live Page only. The Edge Drawer and the Title Sheet did not list it, and an app restart lost it. The only way back to a page was to tap the link again.

## Decision

- **A Phone Tab is a record on the phone.** It holds the Host, the owner (a Topic, or a Session with no Topic), the id of the Window, the URL, the last page, the scroll, and `at`, the time of its first open. A tap on a link, or on its row, keeps the original `at`, so a row keeps its place in the order. The Web View writes the record when the page shows and when it leaves. It writes none for a page that Close Page released.
- **Its lifetime has three ends.** Close Page. A complete Listing of the Host that no longer has the Window. Deleting the Host. A Listing is complete when every live Session in it lists its Windows. When one does not, nothing is pruned, because a Window missing from a partial Listing is not a Window that is gone. A Phone Tab opened at or after the time of the Listing is kept: the Listing is older than the page. The same Listing releases the Live Page of a pruned Phone Tab.
- **The rows are in two groups.** Group 1 is every page open on the phone for the Window: the Phone Tabs in the order they opened, then the Browser Tabs that have a Live Page, in the Browser's order. Group 2 is the other Browser Tabs. A Browser Tab opened on the phone moves up, and after Close Page it goes back down.
- **A URL is one row.** When a Phone Tab and a Browser Tab of the Window have the same URL, the row is the Phone Tab, marked "also on the Mac", and that Browser Tab has no row. Two Browser Tabs with one URL are one row. A row is keyed by the Window and the URL, so a page that moves up keeps its row on screen. The row that the screen shows keeps the tint of [ADR 0038](0038-the-edge-drawer-tints-the-row-on-screen.md).
- **A row says where its page is open in its value.** The accessibility label stays `Tab <title or address>`, as the e2e suites and VoiceOver users know it. The accessibility value is "on this phone", with ", also on the Mac" when the page is also a Browser Tab. The visible name has a 📱 for a page on the phone, and the second line adds "also on the Mac".
- **A Phone Tab has no title.** The phone does not store one, so its row shows the address, until a Browser Tab of the Mac has the same URL and gives the title.
- **The Title Sheet lists the Window on screen only.** The Edge Drawer lists every Window of the Session. The Title Sheet has always listed the pages of the Window on screen, and this does not change that.

## Considered Options

- **Keep the Phone Tab as a Live Page only.** Rejected (D2): the page would be gone after a restart, and its row with it.
- **Prune on every Listing.** Rejected: a Listing in which one Session has no Windows yet would delete the Phone Tabs of its Windows.
- **Show a page that is on both as two rows.** Rejected (D3): two rows for one page, and a tap on either does the same.
- **Put the marks in the accessibility label.** Rejected: the label is the name that the e2e suites press.
