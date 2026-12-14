# The native list is the only Chat View list

Decided on 2026-12-14, at stage 5 of [ADR 0072](0072-the-chat-view-gets-a-native-engine-that-keeps-the-reading-position.md), after stages 1 to 4 passed on the native list.

ADR 0072 gave the Chat View two lists behind a Settings switch until the native list drew every row and the Bottom Slot (D2). Stage 4 did that. Two lists meant two place rules, two sets of row views and an e2e control run on the list that jumps.

## Decision

- **The Chat View has one list, the Chat List** (`modules/chat-list`, `src/components/chat-list.tsx`). The Settings switch `Native chat list` and the setting `nativeChatList` are gone. A settings file that still has the key keeps it unread.
- **The React Native list is gone:** the inverted `FlatList` of `src/components/chat-view.tsx`, its `ListHeaderComponent` and `ListEmptyComponent`, `MeasuredCell`, the JS place of each chat in points from the newest row (`scrollPlaces`, `keepPlace`), and the JS responder of the Pane Swipe. The saved place is only the Anchor Row and the points into it (rule 4 of ADR 0072).
- **The React Native rows are gone:** `ChatRowView` and its row views in `src/components/chat-rows.tsx`, and `LinkedText`. `StatusRow` moved to `src/components/status-row.tsx`: it is in the Bottom Slot.
- **The Chat View has no row budget.** The Chat List measures each row in its layout pass and makes cells only for the rows in view, so the Chat View does not use `useRowBudget` and does not wait for the end of its screen's push. Go to and the Host Screen keep the row budget of ADR 0041.
- **The Scroll log has one wording,** the one of the Chat List: `anchorHeld`, "at the bottom" and "left the bottom". The keep-still lines are gone.
- **The e2e suites have no engine switch.** `e2e/lib/chat-engine.sh` and `MUXIFY_E2E_CHAT_ENGINE` are gone, and steps 9 and 9b of `chat-view` have no React Native control.
- **`modules/chat-text/ios/ChatText.mm` stays whole.** Its only callers now are the Approval cards: `ChatMarkdown` draws a card's text in `SelectableText`, a read-only TextInput. The span lookup opens a link in a card's Markdown, and the tap recognizer clears a selection in a card's text on a tap outside it. The rows do not use it: a row is a `UITextView` of the Chat List.

## What this replaces

- [ADR 0041](0041-a-screen-shows-its-frame-at-once-and-mounts-its-rows-a-few-at-a-time.md): the row budget and the mount after the push in the Chat View. The rest of ADR 0041 stays.
- [ADR 0050](0050-the-chat-view-draws-harness-entries-folds-tool-runs-and-selects-text-in-a-sheet.md): "The rows are no longer `selectable`", and the row budget that counts the flattened rows. The rows select in place in the Chat List. `groupToolRows`, `flattenGroups` and the open state of a Tool group stay in JS.
- [ADR 0052](0052-the-chat-view-selects-text-in-place.md): "The text view" for the rows, and "Pane Swipe". A row's text is a `UITextView`, and the Chat List decides the axis of a drag (D5 of ADR 0072). "The text view" stays true for the Approval cards.

## Considered Options

- **Keep the switch, off by default, as a way back.** Rejected: a list that no suite runs breaks without a sign, and each change of the rows would need both lists.
- **Delete `ChatText.mm` with the rows.** Rejected: a link in an Approval card's Markdown would not open, and a tap would not clear a card's selection.
- **Move the Approval cards into the Chat List as native cells, and delete `ChatText.mm`.** Not now: D3 of ADR 0072 keeps the cards in React Native.

## Consequences

- A change to the rows' look changes only `modules/chat-list/ios/ChatRowLook.swift` and `ChatMarkdownLook.swift`. Jest proves the words that the rows carry (`src/chat/chat-list-encoder.test.ts`, `src/components/chat-view.test.tsx`), and `pnpm test:chat-list` and the e2e suites prove how native draws them.
- There is no Chat View on a platform without the Chat List. The repository has no Android code.
