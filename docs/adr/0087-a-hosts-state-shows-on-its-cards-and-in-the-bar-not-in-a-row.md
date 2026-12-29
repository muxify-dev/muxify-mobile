# A Host's state shows on its cards and in the bar, not in a row of the list

Decided on 2026-12-19, after the user used the release build with two Hosts: "each time I see it the UI jumps, and I
don't necessarily like that. Ideally, all that should happen in the background and we should show the state in topics
instead." This is decision W1 of the planning page. It supersedes the strip line of
[ADR 0082](0082-home-shows-one-list-of-the-topics-of-every-host.md) and the part of
[ADR 0083](0083-order-changes-wait-behind-show-when-they-move-a-row-on-screen.md) that lets the strip line move the
list.

## Problem

The strip line ("Could not reach X · Try again", "Not updated", "Installing Muxify…", and "Moving …") was the first row
of the list. When it came or went, every row under it moved by 36 pt. The Touch hold only delayed that move until the
finger lifted. A Host that was reading, or an old Host that was installing, had no card to say it, so the line was its only
sign.

## Decision

Updated on 2026-12-29 for the confirmed failure behaviour.

Home reserves a second line in its title on both Board and Sessions. The line stays the same
height even when empty. No status adds a row or covers the list. A card keeps its own icon.

- The line says "Dev Host is slow" from 8 s and "Dev Host not answering" from 18 s in amber.
  At 60 s it says "No answer · Try now" in red. A refusal skips the wait. Edit Host opens
  the Host form for a sign-in refusal or an unavailable tmux.
- The most severe stage wins. Hosts at the same stage share one Try now for the same problem.
  A tap starts one try for each of those Hosts. It takes precedence over other messages until
  the try ends. The line says "Trying now…" for at least 1 s and "Still trying…" from 8 s.
- A Host Outage dims that Host's rows. A tmux Outage affects its Sessions and Windows.
  A Host Server Outage affects Topics and Browser Tabs. Each row keeps its tap and its menu.
  VoiceOver reads the state after the label. A tap opens the row immediately.
- During a move the title names the card and Cancel Move takes the place of ⋯.
  Waiting order changes have their own Show menu (ADR 0088).

## Consequences

The title tells the user about a Host even when it has no card. The Touch hold handles order
changes only. The simulator checks the position and contrast of four cards, the title and
the view control during a loss and recovery in `e2e/notice-still.sh`.
