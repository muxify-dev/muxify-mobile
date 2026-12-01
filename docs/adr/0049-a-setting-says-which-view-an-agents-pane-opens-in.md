# A setting says which view an Agent's Pane opens in, and the Header icon always switches it

> Changes the point "Every Pane where an Agent runs opens in the Chat View" of [ADR 0045](0045-the-chat-view-takes-the-surfaces-place-and-a-header-icon-switches-it.md).

Decided on 2026-12-01, at Gleb's request.

The Chat View is in development. Until now, the Chat View setting turned the whole Chat View on or off: off, no Pane offered it, so the Header icon, the Grip action and ⇧⌘C were not there. Gleb wants to try the Chat View on any Agent's Pane while Agents still open in the terminal, and to make the Chat View the start view when he is ready.

- **The setting says which view an Agent's Pane opens in.** "Open Agents in the Chat View" is off by default. On, every Pane where an Agent runs opens in the Chat View. Off, it opens in the Terminal View.
- **The switch is always there.** For every Pane where an Agent runs, the Header icon, the Options toggle, the Grip action and ⇧⌘C switch the view, with the setting on or off. A Pane where no Agent runs still has only its Terminal View.
- **The user's switch for a Pane wins over the setting**, and stays in memory, as before.
- **A settings file from before keeps its choice.** The old `chatView` key, when on, opens Agents in the Chat View.

## Considered Options

- **Keep one setting that turns the Chat View on or off.** Rejected: to try the Chat View on one Pane, the user had to make it the view of every Agent.
- **Two settings: one to offer the Chat View, one for the start view.** Rejected: the switch costs nothing when the user does not tap it, so there is nothing to turn off.

## Consequences

- With the setting off, the Chat View shows only after a tap. Until then, the phone does not watch the Pane's Approvals, so they show in the terminal.
- The Grip action list and Keyboard Shortcuts always list the Chat View's switch.
