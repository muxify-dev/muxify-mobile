# The Title Sheet lists Phone tabs and Opened on Mac apart, and a page on the phone is always a Phone Tab

> **Status: replaced by [ADR 0107](0107-a-page-on-the-phone-is-a-tab-of-its-window.md),** except the match key and the titles that the phone sees.

Decided on 2026-12-08, in Gleb's answers D1, D2, D3 and D4 of the phone-and-mac-tabs proposal.

> Changes in part [ADR 0056](0056-the-phone-keeps-its-phone-tabs-and-lists-them-first.md): the points "The rows are in two groups", "A URL is one row", "A row says where its page is open", "A Phone Tab has no title" and "The Title Sheet lists the Window on screen only". The record, its lifetime and its prune stay.

Gleb asked for the pages of the phone apart from the Mac's in the Title Sheet, a way to close a phone page from there, and real titles for the Mac's Tabs. Before this, one header, "Browser tabs", held both, with a 📱 on the phone's rows. A Mac Tab opened on the phone was a Live Page only: an app restart, or the Mac closing the Tab, took it out of the phone's group by itself. A Phone Tab and a Mac Tab were one page only when their URLs were equal, so `…/pull/160#issuecomment-1` and `…/pull/160` were two rows.

## Decision

- **A Mac Tab opened on the phone is a Phone Tab of its Window (D1).** A pick of a Mac Tab opens its URL as a tap on a link does. So every page on the phone is a stored Phone Tab, and a Live Page always belongs to one. The rule "a Tab that the Host lists no more is released" goes: the Mac closing its Tab does not close the phone's page.
- **Two groups, each under its own header.** "Phone tabs", with the SF Symbol `iphone`, comes right after the Windows. "Opened on Mac", with `laptopcomputer`, comes after it. A group with no rows has no header. The rows lose their 📱: the header says where the page is.
- **Phone tabs lists the Phone Tabs of every Window that the list shows (D4).** The Window on screen first, then the others in the list's order, each Window's in the order they opened. A row of another Window names it on its second line: "Window 2 tests · github.com". Opened on Mac lists the Mac Tabs of the Window on screen only.
- **One match key for both sides.** A Phone Tab and a Mac Tab of one Window are one page when the Mac Tab's `matchKey` is the key of the link that opened the Phone Tab, or of the page it shows now, after redirects. `matchKey` is desktop Muxify's `TabURL.matchKey`: no `#fragment`, the scheme and host in lower case, no trailing `/`. A query string stays. That Mac Tab has no row in Opened on Mac, and the phone row says "also opened on Mac". Two Mac Tabs with one key are one row.
- **Close closes the phone's page only (D2).** A swipe left on a Phone tabs row shows a red Close, and its long-press menu has Close too. A full swipe does not close by itself: the page loses its form text and scroll. Close does what Close Page does: the record and the Live Page go. A row that was also opened on Mac goes back to Opened on Mac. Opened on Mac rows have no Close. The list is a plain SwiftUI `List`, edge to edge, so the rows can swipe.
- **The phone keeps the titles it sees.** A Phone Tab record has `title`, from the Web View. The page itself sends its `document.title`, at once and at each change, from a script the Web View injects: WebKit's own title stays empty on a page that loads through the Host's proxy, and a later change of title fires no navigation event. The phone also keeps the last title it saw for each page of a Host, by match key, for its 500 latest pages. It goes with the Host. A row's name is the title the phone saw last, else the Mac's title (ADR 0134 of desktop Muxify stores it), else the address without its scheme.
- **The value says where the page is.** The accessibility label stays `Tab <name>`. A Phone tabs row's value is "on this phone", or "on this phone, also opened on Mac".

## Considered Options

- **A Mac Tab opened on the phone stays a Live Page only.** Rejected (D1): a row in Phone tabs could then disappear by itself, which the group's name does not say.
- **Close closes the Mac's Tab too.** Rejected for now (D2): it needs a Host Server request and has open questions of its own. It stays the Task "Close a Browser Tab on the Mac from the Title Sheet", with the same swipe.
- **Phone tabs of the Window on screen only.** Rejected (D4): the Edge Drawer lists the Phone Tabs of every Window, and a page there could not be closed from the sheet without going to its Window first.
- **Exact URL equality.** Rejected: a fragment or a redirect made one page two rows.

## Consequences

- A record of an older build has no `title`: its row shows the address until the page loads again.
- A Place that an older build wrote for a Browser Tab has no Window on disk. It reads as a Phone Tab of the Place's Window.
- With an old Host CLI, the Mac's Tabs have the Browser History title or none, and the phone's own titles fill the rows of the pages it opened.
