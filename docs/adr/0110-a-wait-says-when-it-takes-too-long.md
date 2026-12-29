# An Outage has a cause and a stage

Decided on 2026-12-28. This replaces the rule that all long waits show the same note.

## Problem

A lost link could say "Reconnecting to Dev Host" for a minute. A screen that opened during the repair
started the wait again. The user could not tell which records were affected or when to check the Host.

## Decision

An Outage names the Host, the cause, the time the wait began and the stage. The first dial that has
no answer starts the clock for the screens that share that dial. The Link Watch keeps the time of a
lost link through each retry, including Try now. The Host Server uses the time it asked for a fresh
Listing. The first answer ends that wait.

A Topic open has its own clock from the tap. Both the switch picture and the Connection
Screen use that time. From 8 s Home dims the records of the Host until the open ends,
even when the Host sends updates to its Listing. The first paint ends the wait on screen.
When the user goes Home before that paint, the Attach can finish off screen.

| Elapsed time | Stage | Words under the M |
| --- | --- | --- |
| Less than 8 s | None | None |
| From 8 s | Slow | This is taking longer than usual. |
| From 18 s | Not answering | Dev Host does not answer. Trying again. |
| From 60 s | Needs you | Still no answer. Check that Dev Host is on and that this phone is online. |

The first threshold is the Link Watch probe time. The second is the sum of its quick waits
(0, 1, 2, 5 and 10 s). A test keeps them equal. The Grace Time of an open Session stays at 10 s,
unless an action of the user waits for the link.

A refusal goes straight to Needs you. For example, a refused sign-in says "Dev Host did not accept
the sign-in." and offers Edit Host. The Link Watch stops its retries. A changed host key remains a
safety question. A Session that ends does not put its Host in an Outage.

## Which records change

A Host or sign-in problem affects every record of that Host. A tmux problem affects its Sessions
and Windows. A Host Server problem affects its Topics and Browser Tabs. A page failure affects
only its Browser Tab.

## Consequences

The loading screen, the Session title and the lists can use different words for one stage.
A screen that opens during a repair can show the current stage at once. A source that takes
a long time in normal use, such as a Host CLI install, can omit the note.
