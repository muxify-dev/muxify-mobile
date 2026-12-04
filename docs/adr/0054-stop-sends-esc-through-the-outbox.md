# Stop sends Esc through the Outbox

Decided on 2026-12-04, in Gleb's review of a planning page for the Chat View. In the Chat View the user cannot see the Agent's terminal, so the user had no way to end a running turn but to switch to the Terminal View and press Esc on the Key Row.

The docked Composer now has a Stop button. It sits in the round button's place in the field's corner, where Send sits, and shows while the field holds no text and no Attachment.

- **Stop sends Esc into the Pane through its Lane**, the way the Key Row does ([ADR 0022](0022-every-pane-input-goes-through-the-outbox.md)). There is no new Host verb. Stop works for every Agent that takes Esc, with or without a Chat Adapter.
- **Stop must reach the Lane from the Scrollback.** `press` on the Pane view spends a key to leave the Scrollback. The Chat View shows no Scrollback, so a Stop that did only that would do nothing. Stop uses `pressNow`, which leaves the Scrollback and then presses.
- **Stop is on offer only when it is right.** The Status is `working`, no Approval is open (Esc would answer the Agent's dialog), the Chat Adapter runs, and the Agent has no `say` verb. An Agent with its own `say` verb has its own way to stop, and Esc may not mean "stop" for it. The Connection must be up: an Esc that waits in the Outbox for the Connection would end a turn that the user did not mean to end.
- **One tap is one request, and the number of Esc is a table.** `ESC_PRESSES` in `src/chat/stop.ts` says how many Esc an Agent takes. OpenCode takes two: the first arms the interrupt and the second, within 5 s, ends the turn. So its one request sends two Esc with a gap of 150 ms. Every other Agent takes one. The button then shows "Stopping…", off, so a second tap cannot send more.
- **A request ends when the feed shows the end.** Codex, Pi and OpenCode move the Status off `working` about 1 s after Esc. Claude Code does not: its Status stays `working`, but its Transcript gets an Entry with `meta` `interrupt` (drawn as an "aborted" Marker). So a request ends on the first of two events: the Status leaves `working`, or an `interrupt` Entry arrives with an index at or above the Entry count at the tap. In the second case Stop stays away until a new turn starts, a new user Entry after the interrupt or any Status change, so the stale `working` does not bring it back. A request that no event ends in 8 s ends by time, and Stop is on offer again if the Status still says `working`.
- **The state is one small type.** `StopState` is `idle`, `sent` or `stopped`, and pure functions in `src/chat/stop.ts` move it from the feed. The Composer draws what `stopButton` says.

## Not decided here

- **A hardware Esc binding.** Esc from a hardware keyboard in the Chat View types into the docked Composer, as every key does ([ADR 0046](0046-the-chat-view-docks-the-composer.md)). Stop has no key of its own in this change.

## Considered Options

- **A Host verb that stops the Agent.** Rejected: the Outbox already makes a key arrive one time across a break, and each Agent's Esc is the same act as the user's own.
- **Stop in the Header, or as a row in the chat.** Rejected: the round button is where Send is, so the user's thumb is already there, and the field is empty exactly when the Agent works and the user has nothing to send.
- **End the request only by Status.** Rejected: Claude Code's Status stays `working` after Esc, so "Stopping…" would not end and Stop would come back at once.
