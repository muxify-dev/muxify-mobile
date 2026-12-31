# Split and New Window happen one time

Since 2026-12-21 this joins [ADR 0098](0098-every-change-to-the-host-waits-in-one-outbox.md): one Outbox holds every change, with one rule for each kind. The rules below hold.

Split and New Window went to tmux one time. When the Connection broke after
the line left the phone, the app could not know if tmux ran it. The Alert said
that the verb failed, and a second tap could make a second Pane or Window.

These verbs change a Session. They use the verb Lane of the Outbox.

## The Op

The Attach has a Verb guard with its own token and one count that only grows.
Each verb gets the next number, its Op. The Session keeps the highest Op it
took in the user option `@muxify-op-<token>`. tmux and other clients do not
read it, it changes no behaviour, and it ends with the Session.

The verb line is `if-shell -F` on the compare of ADR 0019: tmux runs the verb
and writes the Op only while the Session's Op is below this one. The same
chain then reads the Op back. The verb is done when the read shows the Op.

## Across a break

The guard keeps one unconfirmed verb. When the Connection breaks before tmux
answers, the tap ends with no Alert, and the Log says that the verb waits. On
the next Connection the guard reads the Session's Op, after the Outbox and
before Zoom:

- At or above the Op: tmux ran it. Nothing is sent.
- Below the Op before the limit, the guard sends the same line again with
  the same Op. If a late line already ran it, tmux refuses the copy.
- Below the Op at or after the limit, the guard reports that it did not run.
- The Session is gone, or the tmux server started again: the verb is dropped,
  with a Log line. A new server can give a new Session the old id, and the verb
  must not go there.

## Thirty seconds from the tap

Each tap starts its own 30 s limit, even behind a tap with no answer.
A Split or New Window can wait while the Link Watch tries a lost link.
Before the first send on a new Connection, the guard checks the original
server PID and the Session's Op. A check that finishes too late cannot send.

At 30 s an unsent tap expires. Its Placeholder offers Try again and Close.
Try again starts a new limit in the same frame. Close can cancel an unsent
retry. If the line already left the phone, 30 s says “Not known yet”.
The guard still reads the Op when the link comes back. An earlier deadline
of 20 s marks a line in doubt without ending this check. When tmux refuses,
its reason stays in the Placeholder until Close.

Each Attach that runs a verb leaves its own `@muxify-op-<token>` option on
the Session, and nothing removes it. A user option changes nothing, so the
options are left there. They show in `tmux show-options`.

On tmux below 3.2 there is no compare. The verb runs without the guard, and a
verb with no answer is dropped at the break, never sent again.

## The Pane the verb made

A verb that makes a Pane must say which one (ADR 0039). So the guarded line
also records the new Pane next to the Op, in `@muxify-op-pane-<token>`, with
`set-option -F` and `#{pane_id}`. The option is apart from the Op, because the
compare of the Op reads a number. The read after the verb gets the Op, this
Pane, and the Pane that is active now, in that order.

With the Zoom preference on, the split has `-Z`, so the new Pane fills the
Window in the same step. A zoom sent after the split showed the two halves for
a moment, and stopped the slide of the new Pane. tmux below 3.2 refuses `-Z`
here, so its split has none and the zoom comes after, as before.

The read after a break takes the recorded Pane. The active Pane would be
wrong then: the user can have moved since. A tmux below 3.2 has no guarded
line and no break read, so it takes the active Pane right after the verb.

The guard ends every tap as made (with the Pane), refused, or dropped, and
reports it once. Before, it said nothing after a break. Now a verb that ran
before the break ends as made. A Session that is gone, a server that started
again, a read that failed, a verb of tmux below 3.2 that was lost, and a tap
that was never sent all end as dropped. A tap whose promise ended at the
break still gets its end later.
