# Home replaces the Host Screen

Decided on 2026-12-16, on the Task "Remove the Host Screen: Home shows the Board of every Host" (D1 to D8, which Gleb made on 12-16).

> Supersedes in part:
> - [ADR 0012](0012-one-connection-per-host.md), where a focused Host Screen holds its Host's Connection: Home holds one Connection for each expanded Host.
> - [ADR 0013](0013-home-reads-every-host-on-focus.md), where Home shows the first rows of each Host and the Host Screen shows the rest: Home shows each Host's full Board.
> - [ADR 0020](0020-the-topic-place-is-the-phones.md), [ADR 0030](0030-a-place-belongs-to-a-topic-or-a-session.md) and [ADR 0061](0061-one-link-rule-for-every-view-of-a-pane.md), where Back or `dismissTo` goes to the Host Screen: it goes to Home.
> - [ADR 0024](0024-the-host-screen-has-the-macs-two-views-and-go-to.md), where the Host Screen has the two tabs and Go to: Home has one view control and Go to (ADR 0077).
> - [ADR 0025](0025-the-phone-reaches-a-host-only-through-its-host-server.md), where the Host Screen draws the `snapshot` subscription: each section of Home draws it.
> - [ADR 0026](0026-one-host-problem-per-host.md) and [ADR 0060](0060-a-screen-notice-has-a-kind-that-sets-how-it-shows.md), where the Host Problem is a Blocker Banner on the Host Screen, and "Updating…" and "Not updated" are a Wait and an Event: on Home they are the one line of state in the Host's header.
> - [ADR 0036](0036-a-hold-at-the-right-edge-opens-every-destination.md), where the Host Screen is one step back: Home is.
> - [ADR 0059](0059-go-to-from-another-screen-is-its-own-sheet.md), where the Host Screen has a Go to field: Home has it.

The Host Screen showed one Host, and Home showed the list of Hosts. Each visit to a Host was a push, a read and a wait, and Back from a Terminal went to a screen of one Host. #267 gave Home a section for each Host with its full Board. #270 gave Home the bar with Go to and ＋ (ADR 0077). Nothing is left that only the Host Screen does.

## Decision

- **Home is the only list screen.** It has one section for each Host that is on, in the Settings order. The route `hosts/[id]` and the term Host Screen go.
- **A section** has a header and the Host's Board or Sessions. The header has the Host's name, one line of state and a ⋯ with the Host Options: New Session, New Topic and Mark All as Read. The line of state keeps one height, and its words are "Reading…", "Updating…", "Not updated · {age} · Try again", the Host Problem's title with Try again, "Topics unavailable" and "Installing Muxify…" (`src/domain/host-header.ts`).
- **A saved Listing.** The phone keeps each Host's last Listing. At launch each section draws it at once, marked "Not updated · {age}", until the live Listing comes.
- **A Host Problem stays in its section.** The rows stay, dimmed, and the header gives the problem and Try again. It is not a Blocker Banner, because a Banner on Home would lock every Host.
- **No jumps.** The list keeps the first row on screen in its place when rows above it change. A Listing that comes during a touch, or less than 0.5 s before it, waits until the touch ends (the Touch hold, ADR 0081).
- **One Board | Sessions control** for all of Home (`homeTab`). The tab of each Host (`hostScreenTabs`) goes, and Home has no tab swipe.
- **A tap on a header collapses its section.** The phone keeps this for each Host. A collapsed Host holds no Connection.
- **Go Home.** The order is Home, then the Terminal Screen. Disconnect, the Connection Screen's Go Home and the Grip action Home go back to Home and scroll it to the Host's header. "Go to Host" and "Go to Hosts" are now one Go Home. The Grip action Host Screen is now Home, with the `house` symbol, and a saved `host-screen` slot reads as `home`.

## Considered Options

- **Sections with the first 5 cards and "Show all".** Rejected: they hide the Bench and bring back a screen for each Host.
- **One list of the cards of every Host.** Rejected: it loses the Board order that the Mac and the phone share (ADR 0044), and it jumps the most.
- **One page for each Host.** Rejected: it shows only one Host at a time.
- **Keep the Host Problem as a Blocker Banner.** Rejected: ADR 0026 says that a Host the user only looks at must not stop another Host.

## Consequences

- With 3 Hosts there are 3 SSH logins at each start, and 3 Connections while Home has the focus.
- The header's one line has no room for the Host Screen's notices: the problem's detail, a "Trying again…" line and a ✕ on "Not updated". Try again takes no second tap while it tries.
- An update of the Host's muxify says "Installing Muxify…", as an install does.
- Go Home scrolls to the header and does not expand a collapsed section.
- The `domain/host-screen` module, the native `tab-swipe` module and the e2e helper `host_screen_open` keep their names until a later tidying.
