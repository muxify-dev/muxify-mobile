# A Wait says when it takes too long

Decided on 2026-12-28, after Gleb asked for a note in "it is taking too long" variations, so that the user understands
that there is an issue after a reasonable number of retries.

## Problem

A Wait had one text from its start to its end. A lost link said "Reconnecting to Dev Host" for as long as the Link Watch
tried it, and the Connection Screen said "Connecting" until the failure came. The user could not tell a slow connect
from one that will not work.

## Decision

- **Every Wait says that it takes too long, under its title.** The words get stronger with time:
  - after 8 s, "This is taking longer than usual."
  - after 18 s, "This is taking too long. Something may be wrong."
  - after 60 s, "Still no answer. Check that the Host is on and that this device is online."
- **The times come from the retry policy of the Link Watch.** 8 s is `ASK_MS`, the silence after which the app asks
  whether the link is alive. 18 s is the sum of the quick waits of the Backoff (0, 1, 2, 5 and 10 s): the quick tries
  are used up, and the next ones are 30 s apart. A test keeps the numbers equal to the policy.
- **It counts time, not tries.** One try can hang for many seconds, and most waits do not retry at all.
- **`NoticeLayer` adds the note**, because it knows when each Wait began (ADR 0060). No screen words it. A source that
  knows an earlier start gives it: the Link Watch counts from the loss, and a Host Write from its send.
- **The Connection Screen shows the same words** in the style of its reason line (ADR 0093). It keeps the room of the
  line empty from the start, so the steps do not move when the note comes.
- **Work that is long when all is well opts out** with `takesLong`: the install and the update of the Host CLI.

## Considered Options

- **A Banner of its own for the note.** Rejected: only one Banner shows at a time, so it would hide the Wait and its
  Try now.
- **An Event after some time.** Rejected: nothing has failed yet, and the user would have to close it.
- **A count of tries, such as "Try 5".** Rejected: it says how the app works, not that there is an issue.

## Consequences

- A read of the Host has a Deadline of 10 s, so its Wait shows only the first note before the failure.
- The Chat View's line for a slow Agent start keeps its own words and time, because its fix is in the terminal.
- Home shows no Wait for its own tries (ADR 0087, ADR 0090), so it shows no note.
