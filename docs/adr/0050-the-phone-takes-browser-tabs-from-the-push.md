# The phone takes the Browser Tabs from the push

The Edge Drawer and the Title Sheet listed the Tabs of a Window with one `browser_tabs { window }` request for each Window, each time the drawer opened (ADR 0025). The Tabs came after the Panes, and a Tab that the Mac opened while the drawer was open did not show. The Host Server now pushes the Tabs of each Window with the Window, in the `snapshot` and `topic` items (Muxify ADR 0127). The phone takes the Tabs from the push.

We decide the following.

- **Each Window has `BrowserTabs`.** `SnapshotWindow` and `TopicWindow` hold `browserTabs`, which is `{kind: 'pushed', tabs}` or `{kind: 'unknown'}`. The parser reads the key `browser_tabs` once, at the boundary. A list, also an empty one, is `pushed`. A missing key is `unknown`: a Host CLI that does not push Tabs. So "no key" is never "no Tabs".
- **A pushed Tab has no id.** The push gives `url`, `title` and `active`. `BrowserTab` has no `id` any more, and a row is keyed by its place in its Window's list.
- **Where the Tabs of a Window come from.** The Topic that the Attach holds, over the Listing's snapshot, which serves a Session with no Topic. `pushedTabsByWindow` puts both in one map by Window id.
- **The ADR 0017 filter applies to the pushed Tabs.** Where the phone uses a pushed list, it runs `reachableTabs` on it, as it does on a `browser_tabs` answer. The Host Server sends all Tabs, and the filter stays a rule of the phone.
- **A read is the fallback only.** A Window whose Tabs are `unknown`, or that no push lists yet, is read with `browser_tabs` as before, once each time the drawer or the sheet opens. A Window with pushed Tabs is never read. The restore check of a Place's Tab in the Web View uses the pushed Tabs of the active Window when it has them, and reads otherwise.
- **The Tabs change while the drawer is open.** The drawer builds its rows from the pushed Tabs on each render, so a Tab that the Mac opens shows with no new open.

## Considered Options

- **Keep one `browser_tabs` read for each Window and send it earlier.** Rejected: it is still one request for each Window, and a Tab that the Mac opens later does not show.
- **Treat a missing key as no Tabs.** Rejected: an older Host CLI would then show no Tabs at all, with no read to correct it.
- **Give a pushed Tab an id of its own.** Rejected: nothing uses the id but a row key, and the place in the list is enough for it.
