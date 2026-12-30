# A Host-only address loads through the Host

A page at a Host-only address, such as `http://localhost:5173`, `http://devbox:8080` or `http://192.168.1.20`, loads in the Web View from the Host, as the Host's own browser sees it. The URL does not change. This decision replaces the listing rule of [ADR 0017](0017-browser-tabs-the-phone-can-reach.md) and the "Every host is tried" item of [ADR 0055](0055-a-tap-on-a-link-opens-a-phone-tab.md) for Host-only links. The rest of both ADRs stands.

Before this, such a page loaded on the phone. On the phone, `localhost` is the phone, and `devbox` has no address, so the page failed. ADR 0017 did not list these Browser Tabs for that reason. A tapped link in a Pane was tried, and it failed.

We decide the following.

- **The app has one SOCKS5 proxy for each Host.** The module `modules/web-proxy` listens on the loopback of the phone. It takes CONNECT only, with an IPv4 address, a domain name or an IPv6 address, and no authentication. The proxy decides nothing. For each CONNECT it tells JavaScript the host and the port, and JavaScript answers with where the bytes go. It refuses the connection when JavaScript does not answer in 10 s.
- **The Web View of a Host loads every page through that proxy.** A local patch to `react-native-webview` has a prop `proxy={{ id, port }}`. It makes the page's `WKWebsiteDataStore` the one for `id`, with a SOCKS5 proxy configuration at `127.0.0.1:port`. The Host ID selects the data store even if the proxy cannot listen yet. Port zero selects only the store. If the proxy starts again on another port, WebKit uses the new port for new connections in the same store. The page keeps its form, scroll position and history. Every Live Page of a Host has that Host's proxy.
- **A Host-only address goes down an SSH channel.** `routeOf` in `src/browser/host-routes.ts` sorts the host with the rule of ADR 0017, now `hostReachability` in `tabs.ts`. A host-local or tailnet address goes through the Host. A public address loads from the phone. For a Host-only address, the Connection opens an SSH `direct-tcpip` channel with `forwardLocal`, and the proxy pipes the page's bytes to that listener. The Host's sshd resolves the name and dials it, so `devbox` and `localhost` mean what they mean to the Host. The Host does not need new code.
- **The tailnet goes through the Host too.** The Mac is on the tailnet, and the phone may not be. A page then loads the same way for both. A public address needs no Host, and the Mac's network is no help to it.
- **One tunnel serves each host and port.** The Connection keeps one forward for each host and port. Every page and request of the Host shares it. It is dropped when its channel closes, and the next request opens it again. All of them close when the Connection ends.
- **A port that is down on the Host shows "The network connection was lost."** `forwardLocal` takes the proxy's connection before the Host's sshd dials the port, so the proxy has already said "connected" when the dial fails. WebKit then sees a connection that drops, not one that is refused. The Web View still shows the reason and **Try again**. A library call that opens one channel and reports its failure would give the true reason.
- **No Connection means a refused connection.** A Host-only request while the Host has no live Connection fails with "the Host is not connected", and the Web View shows its reason and **Try again**. The phone does not open a Connection for a page request.
- **Each Host has its own website data.** Cookies and storage of two Hosts do not mix, so `localhost:3000` of one Host is not `localhost:3000` of another. A page that the Web View loads from the phone's default data before this change loses its sign-in once.
- **Every web Browser Tab is listed.** `reachableTabs` is now `webTabs`: it leaves out only a Tab that is not an http or https page. The Title Sheet and the Edge Drawer list Host-only Tabs of the Mac.
- **Open in Safari stays off for a Host-only address.** Safari does not use the proxy.
- **The proxy needs iOS 17.** The app supports iOS 16.4 and later. On iOS 16 the Web View has no proxy and the data store is the default one, as before this change. A Host-only page there fails with the reason, as it did. The Tab is still listed.

## Considered Options

- **A proxy in desktop Muxify, on the Mac.** Rejected: it puts code on every Host, and the phone has the SSH channel already.
- **A forward for each page, with the URL rewritten to `127.0.0.1:<port>`.** Rejected: the address changes, so a page that names its own origin, a cookie of the host name, and a link to another port break (ADR 0015).
- **A `WKURLSchemeHandler`.** Rejected: WebKit does not let one take `http` and `https`.
- **Send every request through the Host.** Rejected: a public site would load slower from the Mac for no gain, and it would not see the phone.
- **Keep Host-only Tabs out of the lists.** Rejected: the pages now load, and a Window's Tabs are what the Mac has open.
- **Open a Connection for a page request.** Rejected: a Web View request would hold a Connection that no screen holds, against ADR 0012.
