# Back from a link goes to the screen it came over

A `muxify://select` link opens a Session from a web page, a chat or another
app. Back from that Session went to Home, as it does from every Terminal
Screen. But a user who taps a link in a page reads the page, looks at the
Session and wants the page again.

## Decision

Back from a Session that a link opened goes to the Muxify screen that was on
top when the link came. That is also so when the link comes from another app.

- **One Attach, so one place.** The app holds one Attach (ADR 0007), so the
  Terminal Screen or the Web View of the earlier Session cannot wait in the
  stack. A light screen, `return-to`, stands there for it. It holds the Host,
  the Session, the Topic and the page. When Back shows it, it opens the Session
  again and the place's own screen takes its place. Until then it asks the Host
  nothing.
- **The other screens stay as they are.** Settings, its pages and a sub-agent's
  chat need no Attach. A sheet closes, as before.
- **Back says where it goes.** Beside the chevron stands the name of the page,
  Topic or Session, or its kind when the name is too long for the bar. A chevron
  on its own goes to Home.
- **Links add up.** A second link goes Back to the first one's Session, and then
  to the page. Go Home leaves them all.
- **No earlier screen.** After a cold start, over Home, and for a link to the
  Session that the Terminal Screen shows already, Back goes to Home.
- **A Session that has ended** stops on the Connection Screen, which says so and
  offers Go Home.

## Considered Options

- **Keep both Terminal Screens in the stack.** Rejected: both would draw the one
  Attach, and the Surfaces of one Pane would exist two times.
- **Hold two Attaches.** Rejected here: ADR 0007 keeps one, and a visit back to
  a Session is short on a Connection that is up.
- **Take over the Back button and keep Home in the stack.** Rejected: the Back
  Swipe shows the screen under this one, and it would show Home.
