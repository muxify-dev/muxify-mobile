# Tailscale inside the app, for the Hosts that ask for it

A Host on a tailnet could only be reached while the Tailscale app's VPN was on, for the whole phone. We decide that Muxify can join the tailnet by itself: a Tailscale node (`tsnet`, userspace, built from Go in `modules/tailnet`) lives in the app, and the user signs it in under Settings › Tailscale. Only Muxify's own SSH Connections use it, and the phone's other traffic does not go through it.

- **A Host opts in.** The Host has "Connect over Tailscale" (`overTailscale`). Its Connections go through the node, and every other Host connects as before. No address rule picks Tailscale on its own: a MagicDNS short name and a LAN name look the same, and the Tailscale VPN may still be on.
- **One dial for each Connection.** The SSH library opens its own socket and cannot take a tailnet connection. `connectToHost` asks the node to dial the Host first, so a Tailscale failure reaches the user as itself ("sign in to Tailscale in Settings first", "could not reach … over Tailscale"). The node then hands the library a port on 127.0.0.1 that carries that one connection and closes after it, or after 30 s with no connect. The host-key check is by Host id, so the loopback address does not change it.
- **The node starts when needed.** It starts at launch, in the background, when it has been Running since the last Sign out (a `signed-in` marker beside its state), and otherwise on Sign in or on the first Connection over Tailscale. A Connection waits up to 20 s for the node to be Running, and fails at once with "sign in to Tailscale in Settings first" when the node waits for a sign-in. Sign in is offered only to a node that waits for one, because asking a signed-in node to sign in makes it sign in again.
- **The node is this install's.** Its state is in Application Support, not in the backup. Sign out logs the node out and deletes its state, so the next Sign in is a new node named `muxify-<device>`. The node's logs stay in the app: they are neither printed nor uploaded to Tailscale (`ts_omit_logtail`).
- **The Local Network permission.** The node looks for direct paths to its peers, also on the local network, so iOS can ask for the Local Network permission once. `NSLocalNetworkUsageDescription` says why.
- **The Go node is built, not committed.** `modules/tailnet/build.sh` builds `TailnetKit.xcframework` for the device and the simulator. The podspec runs it at `pod install` when the xcframework is missing or older than `go/` or `build.sh`, so a build machine needs Go (any Go ≥ 1.21 fetches the toolchain that `go.mod` names).

Browser Tabs (ADR 0017) still open in the system web view, which does not go through the node: a Tab at a tailnet address needs the Tailscale VPN as before.

## Considered Options

- **The Tailscale app's VPN.** It stays possible, and a Host without the switch uses it as before. It puts the whole phone on the tailnet, and on iOS it takes the one VPN slot.
- **libtailscale's C API or TailscaleKit.** Rejected: the sign-in URL and the state come only through its LocalAPI over a loopback proxy. Our own 300 lines of Go call `tsnet` and its LocalClient directly.
- **A SOCKS proxy from the node** (`tsnet` Loopback). Rejected: the SSH library has no proxy option.
- **A long-lived local listener for each Host.** Rejected: a dial error would reach the SSH library as a closed socket, and the user would read a handshake error instead of the Tailscale one.
