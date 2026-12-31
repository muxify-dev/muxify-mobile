# A Screen Notice has a kind that sets how it shows

Decided on 2026-12-07. Revised on 2026-12-29 after the failure behaviour review.

## Decision

Use an Inline Notice where the user started the action. The button, list header,
row or Session title keeps its size. A change in the message must never move a
row or take a tap from another control. The user can still scroll, edit or go back.

The source of the work owns its time. A Host Read can update an existing list.
A Host Write keeps its submitted values for Check while the user edits the form.
The Link Watch uses the first loss for all later retries. See ADR 0110 for the stages.

Only a result without a visible control needs a Screen Notice. An Event needs
an action or a way to close it. A Note reports a result for four seconds.
The newest Event takes priority over any Note. A swipe can dismiss a Note
or an Event that has a close button. A Pointer still leads to content out of view.

A changed host key is a must-answer question. The bottom card stays visible
while the user reads or scrolls. Review shows the fingerprint. Only explicit
acceptance can change trust. Go Home leaves the key unchanged. The Attach
guards each action, including an action that waited before the key changed.

## Consequences

The popup layer takes only Events and Notes. Routine waits and failed reads
have no popup type. Each screen needs a fixed place for the result of its
own work. A system dialog can still ask a question before a destructive act.

## Amended on 2026-12-29. A Window or Pane pick can wait

A Window or Pane pick on a lost link leaves the current Pane in place.
The Attach keeps one pick by tmux ID, outside the Outbox. A direction key
uses the last Layout. A newer pick replaces the old one. Cancel or leaving
the screen clears it.

The second line of the Header shows the waiting pick in amber. A tap on
that line cancels it. The first line still opens the Title Sheet. When
the link comes back, the Attach checks the server PID and the fresh
Topology before it selects a Window or Pane. If the target closed, the
second line says so in red. A changed Host key clears the pick.

## Amended on 2026-12-30. A chat speaks in the title

The Chat View kept an empty line above the messages for a slow or failed read.
The line was almost always empty, so it is gone. The second line of the title
says it, in the pill that Home uses for its Hosts. That line has a fixed
height, so the name above it and the messages below it never move.
The pill lies over that line and takes its width, so the title does not move
to a side either. Words that are too wide for it get smaller.

The title shows one message. A chat comes last: after a pick, an ended Session
or a changed Host key, an Approval, a result, the link, and work on Windows and
Panes. A lost link can cause the failed read, and the user repairs the link first.

A stopped Chat Adapter has a long reason, so the title offers Review, as for
other long results.
