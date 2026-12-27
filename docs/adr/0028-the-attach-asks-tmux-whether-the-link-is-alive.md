# The Attach asks tmux whether the link is alive

ADR 0012 relied on the SSH library's keepalive to find a dead Connection in about 15 s. The library sends keepalives only when the link is idle, and a Connection under an Attach is never idle: the Attach sends tmux commands every few seconds. On 2026-11-22 a Connection stopped answering at 12:38 and stayed in use for minutes: the library still said it was connected, the Attach kept it, and Try again reused it.

## The Attach checks SSH and tmux separately

Amended on 2026-12-27 for D9 and N1 of the shared core brief.

After 8 seconds of silence while a command or an attachment waits, the Attach asks tmux for a reply.
It also runs `true` on a separate SSH channel to the same Host. If a screen already waited for its
deadline, these checks start at once. The SSH library can report an open Connection after it died.

If neither channel answers in the next 8 seconds, Mobile discards the Connection. If SSH answers
and tmux stays silent, Mobile shows a notice. The first Client gets 60 seconds from the start of the
silence. Its replacement also gets 60 seconds. A failed attachment raises the next limit to 120 seconds
and then 240 seconds. A successful attachment restores the first limit.

On return from the background, the Attach asks tmux at once. After 8 seconds without data it discards
the Connection even if SSH still answers. The Swift Link Watch supplies the deadlines and the Backoff.

## Considered Options

- **Fix the keepalive in the library.** It is a prebuilt binary we do not own.
- **A shorter deadline.** It finds a dead link sooner, but it ends healthy Attaches on slow mobile links.

## Consequences

- ADR 0012's statement that a read sent again after a deadline is safe "because the keepalive closes a dead Connection within about 15 s" now holds through the probe, not the keepalive, while an Attach holds the Connection.
- "A Connection is the app's, not a screen's" said that the foreground check asks the transport only, and sends nothing, because a round trip that asks whether a round trip is possible hangs when the answer is no. The foreground check now sends the probe. The deadline answers that reason: the probe cannot hang, because 8 s with no data from tmux ends it.
- Any data from tmux starts the silence limit again. A slow link that still brings Pane output stays open.
