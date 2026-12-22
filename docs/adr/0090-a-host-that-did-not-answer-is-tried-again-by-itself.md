# A Host that did not answer is tried again by itself

Decided on 2026-12-19, after the user reported Hosts that Home showed as lost while they were up: "I'd like to be able
to connect to topics of hosts that are currently considered offline which I know for a fact are online."

## Problem

A Host Problem clears only when a use reaches the Host (ADR 0026). When the hold of Home failed, Home waited for some
other use to clear it: no timer and no try on a return from the background. The only use left was the user's Try
again. So one short failure, such as a dial during a network change, left the Host lost until the user tapped.

## Decision

- **Home holds a Host that did not answer again, by itself**, while it is in focus. A Host Problem of the kind
  `host-unreachable` makes the hold try again by the Link Watch's Backoff: at once, then after 1, 2, 5 and 10 s, then
  every 30 s with jitter (`BACKOFF_MS` in `src/tmux/link-watch.ts`, `useHostListing`). A hold that reaches the Host and
  Try again start the waits from the first one again.
- **The Host Problem shows only after the Grace Time** (10 s from the first loss, `GRACE_MS`). Until then the Link Watch
  has the Host as suspect: the cards, the glyph and the status button say nothing, and the tries go on. A Host that
  refused (not `host-unreachable`) shows its Host Problem at once.
- **A return to the foreground tries at once**, and starts the waits from the first one again. The app's Connections
  forward the app state (`subscribeLifecycle`); the project has no signal for a change of network.
- **A Host that refused does not get a try by itself.** A refused sign-in or a refused Host key does not pass with time,
  and a sign-in that the Host refuses again and again can lock the user out.
- **A try by itself shows nothing** until it ends: no step in the status button, no "just now". A try that fails keeps
  the same Host Problem, so the cards, the glyph and the status button do not change. A try that reaches the Host clears
  the Host Problem, as any use does (ADR 0026), and its Listing goes through the Touch hold as any other (ADR 0083).

## Considered

- **Only on a return from the background.** A Host that comes back while the app stays open (the Mac wakes, the VPN
  comes up) would still stay lost until a tap.
- **Retry in the Connections, for each Host with a Host Problem.** The Connections would dial Hosts that no screen
  shows. ADR 0033 rejects a retry on a timer for that reason: it writes to a Host that the user is not using. Here the
  try belongs to the screen that shows the Host, and stops when the screen leaves focus.

## Consequences

- Home in focus with a Host that is off dials it every 30 s after the first minute.
- Amended in the Link Watch change (PR 9 of the bad-connection work): the waits were 5, 10, 20, 40 and then 60 s, and a
  Host Problem showed at once. The Terminal Screen uses the same Backoff and Grace Time through the Attach.
- ADR 0033's "Nothing retries on a timer" is about Sessions only on a Connection that works, and does not change.
