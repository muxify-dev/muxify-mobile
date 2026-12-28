# Drafts outlive the Attach

Decided on 2026-12-28. It changes in part [ADR 0011](0011-composer-drafts-belong-to-panes.md): "Explicitly closing the Attach releases its Drafts".

The phone holds one Attach. A Session on another Host closes it, and its Composer went with it. So the text that the user typed on Host A was gone after a visit to Host B.

## Decision

- **The Composer belongs to the Host and lives as long as the app.** `src/composer/composers.ts` holds one for each saved Host. An Attach joins it when it opens and leaves it when it closes. This is how the Outbox works ([ADR 0098](0098-every-change-to-the-host-waits-in-one-outbox.md)).
- **A Draft is known by its Host and its Pane id.** The same Pane id on another Host has its own Draft.
- **Every end of an Attach keeps the Drafts**, a Disconnect too. One rule is easier to trust than a list of the ends that lose text.
- **An upload that the close cuts hands its message back to the Draft**, with "Send cancelled. Draft kept."
- **A Say that is on its way keeps its bubble**, because the say Lane of the Host still settles it. A paste that the key Lane had not settled goes with that Lane, as before.

## Not decided here

Drafts still do not survive an app restart, and no Draft goes to the Host or to another device. A tmux server that started again can give a Pane id to a new Pane, which then shows the old Draft. A reconnect of one Attach already did that. The Task "Never lose what Gleb types in the Chat View" decides these.
