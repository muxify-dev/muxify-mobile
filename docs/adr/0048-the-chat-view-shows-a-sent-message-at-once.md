# The Chat View shows a sent message at once

Decided on 2026-12-01, in Gleb's request to show the message that the user sent from the docked Composer. It changes the point "The sent text shows as a user bubble only when the Agent writes it to its Transcript" of [ADR 0046](0046-the-chat-view-docks-the-composer.md). The desktop app uses the same rules.

Before this, the Chat View drew only Entries. After Send, the message was not on screen until the Agent wrote it to its Transcript. While the Agent was busy, that took many seconds, and the user could not see that the Send went.

- **A Send from the docked Composer is a Pending Message until the Transcript has it.** The Chat View draws it at once, after the Entries, as the user bubble of a user Entry, but dimmed. One small line under the bubble says "Sending…" while the Draft uploads or is in the Lane. When the Lane settles it `delivered`, the line says "Sent · waiting for Claude Code", with the Agent's name, or "Sent · waiting for the Agent" when the `head` names no Agent that the phone knows.
- **The bubble's text is the Draft's text**, with the names of its Attachments on a second line. With no text, it is the names only.
- **A send that fails has no Pending Message.** An upload error, a Cancel, a Lane fate `discarded` or `taken` remove it. The text stays in the Draft with its reason, as before. The text is in one place only.
- **The first user Entry that opens a turn after the send began takes the place of the oldest Pending Message of the Pane**, first in, first out. Such an Entry has the role `user`, no `meta`, and a turn past the one of the Entry before it, and its index is at or above the Transcript's Entry count when the send began. Text that no person sent, such as a task notification, is a user Entry in the turn that runs, and takes no Pending Message. The phone does not compare the texts, because the Agent can change the text, for example the path of an Attachment.
- **A Pending Message goes when its conversation goes**: when the conversation id changes (for example after `/clear`), or when the `head` says that no Agent runs in the Pane. A Send to an Agent that has no conversation yet waits for the first conversation that comes.
- **No timeout.** Pending Messages are in memory only, one list for each Pane, kept by the Composer for the life of the Attach. They do not survive an app restart.
- **Only the Chat View of the Pane's own Agent shows them.** A Send from the Composer of the Terminal View makes none, and a sub-agent's Thread Screen shows none.

## Considered Options

- **Keep the rule of ADR 0046: draw Entries only.** Rejected: the user saw no sign of the Send until the Agent wrote it, and a busy Agent can take a long time.
- **Match the Entry to the Pending Message by its text.** Rejected: the Agent can change the text. Claude Code writes the path of an Attachment in its own form, and a hook can add text.
- **Remove a Pending Message after a time.** Rejected: a busy Agent writes a queued message only when its turn ends, which can be many minutes. A timeout would remove a message that is still on its way.
- **Keep the Pending Messages in the conversation store, beside the Entries.** Rejected: the Composer knows when a send starts, goes to the Lane and fails. The conversation store knows only what the Host sent.

## Consequences

- `PendingMessage` and the one matching rule, `stillPending`, are in `src/chat/pending.ts`. The Composer keeps each Pane's list: `send` adds a message when it gets the Pane's conversation, `settle` marks it sent or removes it, and `reconcile` applies `stillPending`. The Draft takes no second Send while one is in the Lane, so a Pane has at most one Pending Message that is not sent.
- The docked `ComposerPanel` gives `send` the conversation of the Chat View. The Composer of the Terminal View gives none.
- `usePendingMessages` applies the rule in the render and in an effect that calls `reconcile`, so no frame shows a message as an Entry and as a Pending Message.
- `chatRows` has a `pending` row kind, after the Entries and the Marker that ends the Transcript. When a new Pending Message comes, the Chat View scrolls to the bottom, also when the user had scrolled up.
- A user Entry that another client sends, or that the user types in the Terminal View, also takes the place of the oldest Pending Message. Without a text match, the phone cannot tell them apart. The next user Entry then takes the place of the next one.

## Changed on 2026-12-22: the bubble is the one place of the text (D4, D5, R8)

- The Pending Message is the Handoff's `pending` Message (`src/composer/handoff.ts`): the text moves from the input
  into it at Send, and the Composer keeps no second copy. `PendingMessage` is what the Chat View gets of it
  (`bubbleOf`). A Say that the Host did not answer in 20 s and 2 sends is `held`: the bubble says "Not sent", and the
  Composer panel offers Send (the same Request id, so the Host gives one message), Edit (the text goes back to the
  input) and Discard. A late answer of the Host still takes a held Say.
- A message that is sent from the Terminal View has a bubble in the Composer, but none in the Chat View (its `route`
  is null). A discard of the Lane hands its text back.
- The Say goes into the say Lane of the Host's Outbox, so the background does not cancel it.

