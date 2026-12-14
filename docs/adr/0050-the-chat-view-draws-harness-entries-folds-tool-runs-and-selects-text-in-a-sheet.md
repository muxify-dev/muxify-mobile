# The Chat View draws Harness Entries, folds a run of tool calls into one row, and selects text in a sheet

[ADR 0052](0052-the-chat-view-selects-text-in-place.md) replaces this decision for iOS text selection. [ADR 0073](0073-the-native-list-is-the-only-chat-view-list.md) replaces "The rows are no longer `selectable`" and the row budget of the flattened rows.

Decided on 2026-12-01, in Gleb's answers D1 to D4 and D6 of the Chat View display fixes. The desktop app draws the same rows and uses the same wire shape. It adds to [ADR 0046](0046-the-chat-view-docks-the-composer.md) and changes one rule of [ADR 0048](0048-the-chat-view-shows-a-sent-message-at-once.md): a `command` Entry also opens a turn.

Before this, the Chat View drew Claude Code's own records as user bubbles with raw XML in them (`<task-notification>…`, `<command-name>…`, `<local-command-stdout>…`). An output record opened a turn, so it took a Pending Message. A turn with seven tool calls took seven rows. A long press on text copied one block, with no range handles.

## Decision

- **The Host decides, the apps draw.** An Entry has three new roles. `command` is a slash command (`"/name args"`) or a `!` shell command (`"! make test"`), and opens a turn. `command_output` is what it printed, ANSI removed, and opens none. `notice` is a finished background task: its `text` is the task's result, and its `notice` object holds `summary`, and, when the Host knows them, `status`, `tool_uses` and `duration_ms`. The protocol stays at version 2. A phone that does not know a role draws no row for it.
- **A command is a monospace user bubble.** Its output is dim monospace text under it, on the same side, closed after three lines, and a tap opens all of it. An empty output has an Entry and no row.
- **A Notice is one line**: a mark for its status (completed, failed, other), the summary, and "33 tools · 9 min" when the usage is known. A tap opens the result when there is one. A `notice` Entry with no `notice` object draws as "Background task finished".
- **A Tool group is one row for a run of two or more tool rows** with no other row between them. A thread row ends a run, as does every other row. The key is `group <index of the first Entry>`, so it holds while the run grows, and a lone tool row that becomes a group keeps its place. The row says "Used 5 tools, now using Bash" and the running call's summary while the last tool has no result, and "Used 5 tools" with "Read ×3 · Grep · Edit" when all are done. The group is closed until a tap, and the Chat View keeps its open state for each key. Open, it shows the member tool rows as they were, indented, and each still opens on its own.
- **Two pure steps build the list.** `groupToolRows` makes the groups, and `flattenGroups` puts the members of the open ones after their header. The row budget of [ADR 0041](0041-a-screen-shows-its-frame-at-once-and-mounts-its-rows-a-few-at-a-time.md) counts the flattened rows, so a long open group mounts a few rows at a time as any list does. The "↓ N new" count uses the rows before the flattening, so that opening a group makes nothing new.
- **A long press on a row offers Copy and Select Text.** A row has text when it is a bubble, assistant text, a tool row, a thread row, a command, an output or a Notice. Copy puts the Entry's text on the clipboard. Select Text opens the Show all sheet for the Entry. A cut Entry offers only Select Text, because the sheet reads the whole text and its Copy copies all of it. An Entry that is not cut has its whole text already, so the sheet opens with no read of the Host. A tool row selects its result, or its call while it runs.
- **The sheet's text is a read-only `TextInput`.** On the iPhone 17 simulator, `Text selectable` gives a "Copy" bubble for the whole block and no range handles. A multiline `TextInput` with `editable={false}` gives a word selection with two handles and the system menu. So no native module is needed. The sheet draws the text in pieces of 64 KB, so that a selection can span a long paragraph, and a 1 MB result still mounts a few views at a time. A selection does not cross pieces.
- **The rows are no longer `selectable`.** A selectable `Text` takes the long press before the row does. The approval card keeps its own.

## Phase 2: the sub-agents that work

Decided on 2026-12-01, in Gleb's ask for "a status in the bottom line that 3 are still active, and to see which on the tap".

- **A background launch looks finished at once.** Its call gets a result ("Async agent launched…") when it starts, and the real end is the later `notice`, whose `task_id` is the thread's id. So the `notice` object gains `task_id`, and a new Conversation Feed item `thread_activity` (`{"thread", "tools", "now": {"tool", "summary"}}`, `now` absent while the sub-agent is idle) says what a running sub-agent does. The latest item for a thread wins. The protocol stays at version 2.
- **One pure function says what runs.** `runningThreads(rows)` is the thread rows with no notice of their id, and with either no result or a background launch (a result that starts "Async agent launched"). The Status row's count and the sheet's list both come from it, over every Entry held, so a row scrolled away still counts.
- **A Host that sends no `task_id` never ends a background launch.** Its notice names no thread, so the row stays running. Desktop and phone ship the wire together, so this is accepted; `thread_activity` is not needed to count, only to say what a sub-agent does.
- **A thread row says what it does** in a Tool group's words: "Used 12 tools, now using Bash" and the call's summary under the row's line. When a notice ends it, the row ends with "33 tools · 9 min" from the notice.
- **The Status row adds "· 3 sub-agents active"** ("1 sub-agent active"; nothing at 0). With any, it is a button, and VoiceOver reads the whole line. A tap opens a page sheet with one row for each: name, title, and the "now using" line. A tap on one closes the sheet and, when it is gone, opens that sub-agent's Thread Screen. The sheet closes by itself when the last one ends. A Thread Screen has no Status row, so it has no count.

## Considered Options

- **Roles on `meta`, with `role` still `user`.** Rejected: an old phone would keep showing the raw XML, and a command's output would still open a turn.
- **Hide the notices, or only the Agent ones.** Rejected: a notice is the cause of the Agent's next words with no message from the user. One closed line is the price.
- **Hide the output of a command.** Rejected: short results such as "Compacted" and a link are what the user wants to see.
- **One group for a turn, across the Agent's text.** Rejected: it loses the order of text and tools.
- **Thread rows inside the group.** Rejected: a sub-agent's row opens its own chat, and it would be one tap deeper.
- **A native selectable text view in each row.** Rejected: it fights the Pane Swipe and the list scroll for the same drag, and the markdown would need drawing again.

## Consequences

- `Entry` has `notice: EntryNotice | null`. `parseEntry` reads the three roles and the object, and throws with the path of a `notice` with no `summary`.
- `stillPending` counts a `command` Entry that is past the turn before it as a turn opener, and no `command_output` or `notice`.
- A `ChatRow` has the kinds `command`, `commandOutput`, `notice` and `toolGroup`, and a tool row has `nested` when a group shows it.
- The Show all sheet has a title for each role.
- The e2e suite `e2e/chat-view.sh` cannot show these rows until a Host CLI sends the roles from a Transcript with harness records.
