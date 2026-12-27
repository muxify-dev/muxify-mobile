# The key Lane drops unsafe input after a break

This changes how the Outbox recovers keys in [ADR 0019](0019-typed-keys-are-numbered-on-the-pane.md),
[ADR 0022](0022-every-pane-input-goes-through-the-outbox.md) and
[ADR 0098](0098-every-change-to-the-host-waits-in-one-outbox.md).

The user types a command and presses Enter. The link breaks. If the Outbox
sends only the text again, the next key can change or run that command.
If it shows the text in a notice, a password can appear on the screen.

## Swift checks all unconfirmed input for one Pane

The Outbox reads the Pane mark first. A Batch that tmux took needs no
second write. The shared KeyLane can send the rest again only if the
destination is still safe and every item is plain text or an arrow less
than 30 seconds old. A plain paste fails this check even on one line.

On failure, the Lane drops the keys and plain pastes. It advances the
mark past a rejected Batch so a late copy cannot type it. The notice
shows a count for keys and a separate sentence for a paste. The user
can close it.

## Composer messages wait separately

A held message keeps its own id. Send puts that message back in the Lane.
Edit puts its text before any newer Draft text. Discard removes that
message. Fresh keys can reach the Pane before the user makes a choice.
Chat still uses its own Lane.
