# The Chat View gets a native engine that keeps the reading position

Decided on 2026-12-14, in Gleb's answers D1 to D7 on the planning page "A native Chat View on iOS keeps the reading position while the Agent writes".

> [ADR 0073](0073-the-native-list-is-the-only-chat-view-list.md) is stage 5: the native list is the only Chat View list. It replaces these parts:
> - [ADR 0041](0041-a-screen-shows-its-frame-at-once-and-mounts-its-rows-a-few-at-a-time.md): the row budget in the Chat View. The native list virtualizes, so the Chat View has no `useRowBudget`.
> - [ADR 0050](0050-the-chat-view-draws-harness-entries-folds-tool-runs-and-selects-text-in-a-sheet.md): "The rows are no longer `selectable`", and the row budget that counts the flattened rows. The rows of a Tool group and their open state stay in JS.
> - [ADR 0052](0052-the-chat-view-selects-text-in-place.md): "The text view" (a read-only TextInput and the ChatText category) for the rows, and "Pane Swipe" (the responder rule). A row is a `UITextView`, and native decides the drag. The Approval cards keep the React Native text view.

The Chat View list jumps under the reader while the Agent writes. The Scroll log says `cause: no cause seen`. React Native 0.86.3 keeps the position (keep-still) only around one mount transaction (`RCTScrollViewComponentView.mm`, lines 1052–1124). A row that measures again after its mount moves every row under it: a tool result that folds, or Markdown that lays out a second time. `minIndexForVisible` does not change this. JS also decides "at the bottom" from the last scroll event, one round trip late.

## Decision

- **The Chat View has two engines until stage 5 (D2).** A Settings switch selects the React Native engine (today's inverted `FlatList`) or the native engine. The React Native engine is the default until stage 4 passes. The e2e suites run the Chat View steps on both engines.
- **The native engine is one `UICollectionView`, not inverted, with a custom one-column `UICollectionViewLayout`.** The iPad uses the same layout with the 720 pt reading column as insets.
- **Each cell is UIKit (D6):** a read-only `UITextView` with TextKit 2. The layout measures each row itself, from its content and its width, in the layout pass. A cell does not size itself, so no height changes after the layout. UIKit gives selection with handles, the Copy menu and links.
- **The layout keeps the Anchor Row still.** The Anchor Row is the first row whose bottom is below the top of the view. These four rules are rules of the layout:
  1. At the bottom, a new row or a row that grows keeps the newest row at the bottom. A frame that gets shorter for the keyboard does the same.
  2. Scrolled up, a row above the Anchor Row that comes, grows, shrinks or measures again moves the offset by the same height, in the same layout pass: the view lays out the rows, then sets `contentOffset`, before UIKit draws the frame. A fling goes on from the new offset. A row below the Anchor Row moves nothing on the screen.
  3. An older page comes above the Anchor Row, so rule 2 holds it. Native sends `topReached` when the top of the view comes within one view of the top of the content, and again when the content changes there, as after a page that is too short to move the view away. JS reads the page.
  4. The saved place of a chat is the Anchor Row's key and the points from its top. On a reopen, native goes to that row before the first frame. When the row is gone, the list opens at the bottom.
- **Native decides "at the bottom"** from the offset when a change comes. JS gets an `atBottom` event later, and uses it only for the "↓ N new" pill and the "seen" row.
- **The Bottom Slot holds React Native views (D3)** that the native list places after its last row: the Approval cards, the Status row, Starting and "Nothing said yet". A change of the slot's height cannot move a row above it.
  - The slot is the one React Native child of the native view. Yoga lays it out at the top of the view, as wide as the view, with the reading column as padding. Native moves its view into the list's content (`SlotHost`), and the layout pass that places the rows takes its height. A change of that height goes through the same place rules as a row.
  - The slot is the last span of the list for the place rules. Scrolled into a card, the card is the Anchor Row. When the rows do not fill the view, the slot ends at the bottom of the view, so the Status row is at the bottom of the screen. With no row, the slot fills the view: what the view says is at the top, and the Status row at the bottom.
  - `measure` in JS reads the shadow tree, where the slot is at the top of the view. Pressability compares each move of a touch with that measure, so a button in the slot would lose its press. Native publishes where it draws the slot as the content origin of its tag, which Expo's shadow node adds for its children, as React Native's ScrollView adds its offset.
  - The slot carries the space under the last row (8 pt), so a slot that fills an empty list fills it exactly.
  - Only the place rules move the offset. When the content gets shorter than the offset, as when the slot shrinks, UIKit animates the offset to the new end, and an offset set during that animation shifts it. So UIKit's own scrolls are instant (`ChatCollectionView`).
- **JS keeps the data and the row rules.** The conversation store, `src/chat/chat-rows.ts`, the Pending Messages, the answers to Approvals, the Composer and the pills stay in JS.
- **The Row Contract (D4) carries the rows to native.** JS sends one `RowBatch` for each change: the order of every row as `{key, rev}`, and the content only of the rows that native does not have (a new key or a new `rev`). Native keeps a cache. When native lost its rows, or the order has a stamp that it does not hold, native sends `resync`, and JS sends every row again.
  - A row's content is what its cell draws, with every word already made in JS ("Used 5 tools", "Show all · 12 KB", the link runs of a text). Native has no row rule.
  - The contract has a content shape for each of the 11 kinds of `ChatRow` now, so a later stage only draws.
  - The batch has a version, `v`. Native refuses a batch of another version.
  - JS sends the batch as one JSON string. One string crosses the bridge, not a tree of objects, and Swift decodes it with `Decodable`.
  - Swift refuses the whole batch for one lone surrogate (half an emoji). So `batchJSON` sends each one as U+FFFD. When native refuses a batch, it sends `refused` with the reason, and JS writes it to the App Log. (Added on 2026-12-28.)
  - Native sends these events: `toggle`, `openThread`, `link`, `showAll`, `topReached`, `atBottom`, `place`, `resync`, the scroll events for the Scroll log (`scroll`, `dragBegin`, `dragEnd`, `momentumBegin`, `momentumEnd`, `content`, `viewport`, `rowHeight`, `visible`, `anchorHeld`), and `swipe`. Offsets are UIKit's `contentOffset.y`.
  - Each cell has the `accessibilityIdentifier` of today's testID, so the e2e suites read it through agent-device.
- **JS parses the Markdown with `marked` (D1)** and maps the tokens to our block model: paragraph, heading, list, quote, code, table and rule, with spans that have the marks bold, italic, code and strike, and a link. The contract does not depend on the token shape of `marked`. The Approval cards keep `ChatMarkdown`.
- **Native draws the block model (stage 3).** `MarkdownLook` places the blocks of an answer in the layout pass, with the numbers of `ChatMarkdown`. Each paragraph, heading, table cell and code block is a text view of its own, so a selection stays inside one of them, as in ADR 0052. A table has columns of one width, and each of its rows is as high as its highest cell, so its height is known before the frame. A code block has its Copy button in a column of its own at the top right. The button copies the code in native and shows a check for 1 s: it sends no event. The marks are font traits, Menlo on the code colour, and a line through. A link is blue with a line under it.
- **The rows select in place (ADR 0052).** A long press or a double tap selects, the handles change the range, and Copy is in the system menu. A tap that ends outside the selected range clears it, also in the same text view. The output of a command stays selectable: a single tap that selects nothing opens or folds it. A batch updates only the cells of the rows that came, went or changed (`performBatchUpdates` and `reconfigureItems`, not `reloadData`), so a selection in another row holds while the Agent writes.
- **A tap on a link sends `link` with the link as JS sent it,** and JS opens it with the handler of the React Native rows (ADR 0061). A long press on a link selects, and shows no preview. (Changed on 2026-12-22 by [ADR 0100](0100-a-long-press-on-a-chat-link-opens-a-link-menu.md): a long press on a link opens a link menu, with no preview.)
- **Native decides the axis of a drag (D5).** A pan on the list starts only for a horizontal drag past 10 pt, away from the back edge, and not while a text view has a selection. It sends `swipe` with `dx` and the velocity. JS keeps the thresholds and the animation of the Pane Swipe.
- **Stages 1 and 2 drew the texts as plain text (D7).** Until stage 3, the switch gave the React Native engine for an answer with Markdown and for a row whose Entries had a link. From stage 3 the switch gives the native engine for every row, and from stage 4 for every Chat View, with its Bottom Slot.

### Where the code is

- `src/chat/chat-list-contract.ts`: the contract in TypeScript.
- `src/chat/chat-list-encoder.ts`: `rowContent` makes a row's content. `encodeRows` makes the next batch from the rows and the `SentRows` that JS keeps for each native list.
- `src/chat/markdown-blocks.ts`: `marked` to the block model.
- `modules/chat-list/`: the Expo module `ChatList` of the native list. `ios/ChatListContract.swift` is the contract in Swift, with `RowCache`. Stage 1 adds the view: `ChatListView` (the `UICollectionView`), `ChatListLayout`, `ChatRowCell`, and `ChatListPlace.swift`, the place rules with no UIKit, which `pnpm test:chat-list` tests. Stage 2 adds `ChatRowLook.swift`: for each row and width it makes one `RowDrawing`, the frames of the row's parts and of its tap targets. The layout takes its height, and the cell draws it, so a cell is never another height than the layout gave it. Stage 3 adds `ChatMarkdownLook.swift`, the part of the drawing for an answer's blocks. Stage 4 adds the Bottom Slot to `ChatListLayout` and `ChatListView`. `src/components/chat-list.tsx` is its JS side, and `src/components/chat-view.tsx` gives it the rows and the slot.
- `modules/chat-list/tests/fixtures/`: the wire that both sides test. Jest writes it from the encoder (`CHAT_LIST_FIXTURES=write`), and `pnpm test:chat-list` decodes it in Swift on the Mac, with no simulator.

### Stages

Each stage is one PR, and the agent-turn probe proves each one on the native engine.

0. This ADR, the Row Contract and the block model in TypeScript and Swift, with codec tests on both sides.
1. The native list with user, assistant (plain text), pending, Marker and turn rows. Rules 1, 2 and 4. The pills, `atBottom`, the Scroll log events, the Pane Swipe and the Settings switch. The agent-turn probe as a step of `e2e/chat-view.sh`.
2. Tool, Tool group, thread, command, output and Notice rows, and Show all.
3. Markdown, code blocks with Copy, selection in place, and links.
4. The Bottom Slot, the older pages (rule 3), Starting and the sub-agents entry.
5. Native is the only engine. The switch, `MeasuredCell`, the Chat View's use of `useRowBudget` and most of `modules/chat-text/ios/ChatText.mm` go, with the `FlatList` branch of `chat-view.tsx` and its `scrollPlaces` and `keepPlace`.

## Considered Options

- **Keep the React Native list and correct each late height change in JS.** Rejected: the correction comes one round trip after the frame that moved, so the user sees the jump.
- **The full rows on each change (D4).** Rejected: with 1,000 rows and an agent turn each 0.4 s, each change converts every row's text on the main thread.
- **Native Markdown, with swift-markdown or `AttributedString(markdown:)` (D1).** Rejected: two parsers, because the Approval cards keep `marked`, and `AttributedString(markdown:)` has no code blocks and no tables.
- **Native Approval cards (D3).** Rejected for now: all the card's forms would be new Swift. **Cards above the list** were rejected: they do not scroll with the rows and take height from them.
- **SwiftUI cells through `UIHostingConfiguration` (D6).** Rejected: a hosting cell can size itself again after its first layout, which is the late change this work removes, and its selection copies a whole block.
- **The JS responder keeps the Pane Swipe (D5).** Rejected: two systems would choose the same drag.
- **Replace the list in one step (D2).** Rejected: one long branch and one large PR.
- **A row carries the raw Entries, and native makes the words.** Rejected: the row rules would be in two languages, and `chat-rows.test.ts` would test only one of them.
- **Expo Records or dictionaries for the rows.** Rejected: an Expo Record has no tagged union, and a JSON string is one value to convert.

## Consequences

- A change of the contract changes both files and the fixtures in one PR. The Jest test fails when the encoder writes other JSON, and the Swift test fails when Swift reads it differently.
- `sameRow` moved to `src/chat/chat-rows.ts`. The React Native row and the encoder use the same rule to decide that a row draws the same.
- The Scroll log reads native events from stage 1. Its line "keep-still acts" gets a native wording, `anchorHeld`.
- There is no Android Chat View list after stage 5. The repository has no Android code.
