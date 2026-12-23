# The edit menu of a Chat message copies or selects the whole message

Decided on 2026-12-22, as decision D3 of the planning page on link and text copy. It adds to [ADR 0052](0052-the-chat-view-selects-text-in-place.md): the selection in place stays as it is.

## Problem

A selection in the Chat View stays in one text view, and a message has a text view for each Markdown block (ADR 0072, stage 3). To copy a long answer, the user had to copy it one block at a time. There was no way to get the whole message, with its Markdown, on the clipboard.

## Decision

- **The edit menu of a selection in a message has two more items: Copy Message and Select Text.** They come right after the system group that has Copy, so they show on the first page of the menu: at the end, the menu put them behind "Next Page" on an iPhone. `RowText` adds them in `textView(_:editMenuForTextIn:suggestedActions:)`, only on the rows of a message: a user bubble, an Agent message, a command and its output. A tool call, a tool result, a marker and the other rows keep the system menu.
- **Native sends the Row Contract event `entryAction { key, action }`**, with `action` `copy` or `select`, and the key of the row. JS finds the Entry from the key (`src/chat/entry-text.ts`).
- **Copy Message copies the whole Entry text, with its Markdown marks**, then shows the Note "Message copied". An Entry that the Host cut is read whole first, as Show all reads it. A failure is an Event, "Could not copy the message".
- **Select Text opens the Show all sheet with the whole Entry** as simple text in a read-only text view. The user selects any range there, across blocks, and the sheet also has Copy. The sheet reads a cut Entry whole, and says when it is over 8 MiB.
- **A row whose Entry the conversation no longer holds** (a new `head` came between the menu and the tap) gets a Log line and the Note "The message is gone".

## Considered Options

- **A new sheet or route for Select Text.** Rejected while it is built: the Show all sheet (ADR 0050) already shows one Entry as simple selectable text, reads a cut Entry whole, and has Copy. A second sheet would be a copy of it.
- **A selection across blocks in the list.** Rejected on the planning page: UIKit keeps a selection in one text view, and the list would need its own selection engine.
- **Copy Message without the Markdown marks.** Rejected: the marks keep the lists, the code blocks and the links when the user pastes the text into another editor or an Agent.
