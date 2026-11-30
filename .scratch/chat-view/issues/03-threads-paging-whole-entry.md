# 03 Threads, older Entries and the whole Entry

Status: done (Gleb accepted on 2026-11-29 with one change, now built: the Thread Screen's title is the sub-agent's name, and the dim line is the Pane)
Blocked by: 02
Review: **Gleb reviews before merge.** It adds a pushed thread screen and two taps (spec, interaction choice 6).

Spec: `../spec.md`. Decisions: mobile ADR 0040 (Host Read), 0041, 0034 (left edge goes back); proposal section 4. Contract: `conversation_entries`, "Opening a thread", `thread?`, `clipped?`. Contract problems 8 and 11 touch this PR.

## Depends on

- [x] 02 is merged. (Gleb accepted 02; this work starts from its tip, 7b92a3c.)
- [x] Contract problem 8 (the shape of `conversation_entries`, and whole Entries over 16 MiB) has an answer from desktop 03. If it stays open, this PR asks for a whole Entry only when `clipped` is below 8 MiB, and shows "Too long to show on the phone · Open Terminal View" above that.
- [x] A Host CLI with desktop 01, 02 and 03, for the live box.

## Files it edits

- [x] New `src/chat/older-entries.ts`: the read of older Entries, `conversation_entries {conversation: <head id>, range}`, as a Host Read through `src/hooks/use-host-read.ts` (ADR 0040). It names the conversation id, not the Pane, so that a `/clear` between the ask and the answer cannot mix two conversations. A `head` reset cancels a read that runs.
- [x] `src/chat/conversation-store.ts`: take older Entries in front of the ones it has, each index once.
- [x] `src/components/chat-view.tsx`: when the oldest row it has appears and Entries before it exist, ask for the next older page. The progress line of the Host Read shows at the top. The rows on screen do not move: the list keeps the place of the row the user reads (`maintainVisibleContentPosition`). A failed read shows its reason with Try again at the top.
- [x] `src/components/chat-rows.tsx`: a clipped Entry ends with "Show all · <size>". A thread row shows the sub-agent's name or type, its tool count when the Entry has one, and a chevron.
- [x] New `src/components/whole-entry-sheet.tsx`: a sheet that reads one whole Entry (`conversation_entries` for one index, not clipped) as a Host Read, with the progress line, Try again, and Copy. It draws long text in pieces, so that 1 MB of text does not mount as one `Text`.
- [x] New `src/app/chat-thread.tsx` and one `Stack.Screen` in `src/app/_layout.tsx`: a pushed screen that subscribes with the thread's conversation id in place of a Pane, and draws the same `ChatView` with its own scroll place. Its Header has the Pane's title and no view icon. The left edge goes back to the Terminal Screen (ADR 0034). It is read-only; any Approval shows on the Pane's feed (contract problem 11).
- [x] `src/ssh/conversation-feed.ts`: follow a conversation by id as well as by Pane.
- [x] `e2e/chat-view.sh`: new steps.
- [x] `CONTEXT.md`: the thread row, "Show all", paging.
- [x] Unit tests next to each file.

## The one change it builds

The user can read the whole conversation: older Entries on scroll up, one whole clipped Entry on a tap, and a sub-agent's own chat on a tap of its row.

## Result you see

Scroll to the top of a long chat: a progress line, then older messages come in above, and the row you read does not move. A long tool output ends with "Show all · 340 KB"; a tap opens it whole in a sheet. A row "Agent · Explore · 38 tool calls ›" opens the sub-agent's chat on its own screen. The left edge goes back.

## Verification

### Unit

- [x] Paging: a store with Entries 600 to 799 asks for the range before 600, and adds them in front with no copy and no gap. A `head` reset while the read runs cancels it (the fake's `cancelled` list) and drops its answer.
- [x] The read names `conversation: <head id>`, never the Pane.
- [x] Whole Entry: the sheet asks once per tap, shows the progress line from the tap's render (ADR 0040), and Try again after a failure.
- [x] A thread row's tap pushes `chat-thread` with the thread's conversation id.
- [x] Log: no Entry text in any Log line, also for the whole Entry.

### Live

- [x] Suite: `MUXIFY_E2E_MUXIFY=<desktop build> bash e2e/chat-view.sh` (through `e2e/sandbox.sh`). Host CLI: desktop 01, 02 and 03.
- [x] Seed: a Claude Code Transcript of 1,000 Entries, made by `e2e/lib/transcript.sh` from the fixture's lines with new ids. One tool result is 400 KB. One `Task` call names a sub-agent whose own Transcript the suite also writes, where desktop 01 expects it.
- [x] Pass when: (a) after a scroll to the top, Entry 0's text is on screen and the row that was on screen before the page came is still on screen; (b) a tap on "Show all" opens the sheet, and the sheet's last line is the last line of the 400 KB result; (c) a tap on the thread row opens a screen whose rows are the sub-agent Transcript's, and a left-edge swipe (`e2e/back-swipe.sh`'s gesture) is back on the Terminal Screen in the Chat View at the same place.

### Perf

- [x] Metric: the longest main-thread hang while a page of older Entries mounts, and while the sheet draws the 400 KB Entry and a 1 MB Entry.
- [x] Probe: the xctrace run of the spec during the steps above, Release build.
- [x] Baseline on `master` first: open the same Pane in the Terminal View and scroll the Scrollback up by the same distance. Record the longest hang.
- [x] Fails when: any hang is over 250 ms, or the place of the row in view moves by more than one row when a page mounts.

## Comments

### Outcome

Built on the tip of 02 (7b92a3c). Gleb reviews it before merge.

**Contract problem 8, answered from the desktop code** (`Packages/MuxifyCore/Sources/MuxifyCore/Protocol/ProtocolMessages.swift`, `ConversationEntriesRequest`; `Conversations/ConversationFeed.swift`):

- `{conversation, from, to}` answers `{entries: [...]}`, clipped at 4,096 bytes as in the push. `to - from` must be under 200 and `from <= to`. Other ranges are `invalid`.
- `{conversation, index, whole: true}` answers one Entry with its text up to 8 MiB. A longer text stays cut, and `clipped` keeps its full size.
- An unknown conversation or index is `failed`.
- The frame limit is 16 MiB on both ends (`HostProtocol.maxFrameBytes`, the phone's `MAX_FRAME_BYTES`). Risk that stays open: 8 MiB of text with many control characters can grow past 16 MiB after JSON escaping.
- The phone asks for a whole Entry at any size. Over 8 MiB, the sheet shows the cut text and "Too long to show on the phone · <size> in all. Open the Terminal View for the rest."

**Evidence.** The logs are in `~/.local/state/muxify-chat-view-impl/logs-m03/`.

- Unit: `pnpm test` passes, 141 suites and 2,355 tests (`test-final.log`). `pnpm lint` has 0 errors and 89 warnings, as on the base. `tsc --noEmit` has 2 errors, as on the base.
- Live (`full-3.log`): steps 1 to 11 pass on a Release build (JS of this branch).
  - Step 9: the progress line shows while the page comes. The row of Entry 800 moves 0 points (one row is 17), and Entry 0 comes on screen.
  - Step 10: 130 to 140 flings reach `LONG-400K-END`, and Copy gives the whole text up to that last line.
  - Step 11: the thread screen shows the sub-agent's rows and none of the Pane's. A left-edge drag goes back to the Chat View at the same first row.
  - Before the pass, run 1 failed at step 7 (Pane A got no text) and run 2 failed at step 7 (the Draft was not in the Terminal View's Composer). Both are steps from 02, and the second failure also came on the base. `chat-view-keys.sh` failed once ("Test crashed with signal kill before establishing connection", also seen on the base) and passed on the rerun (`keys-2.log`).
- Perf: Release, 3 runs each, worst taken (`perf-summary.log`, traces in `traces-m03/`). The master baseline is a Release build of master 3a692b4: Long in its Terminal View, with 40 drags up its Scrollback.

| Trace | All hangs (longest) | The app's own hangs | The app's longest busy streak |
|---|---|---|---|
| master: Scrollback scroll | 0 | 0 | 9 ms |
| paging: answer and scroll to Entry 0 | 34 (344 ms) | 0 | 23 ms |
| sheet, 400 KB | 0 | 0 | 39 ms |
| sheet, 1 MB (2 runs; xctrace hung in run 3) | 0 | 0 | 28 ms |

Every hang in the paging trace is XCTest reading the accessibility tree on the main thread for agent-device: 34.9 s of the 38.2 s that the main thread was busy. The summary now counts those samples apart (`e2e/lib/trace-summary.py`). The row in view moved 0 points in all runs. So the 250 ms bar holds for the app. That read is ten times slower in the long Chat View than in the Terminal View, so a long chat has a big accessibility tree.

**Changes from the plan.**

- The seed comes from `e2e/lib/long-transcript.py`, in the shape of Claude Code 2.1.296, and not from the fixture's lines. It has an `Agent` call (the tool name today), and not a `Task` call.
- The sandbox's Host Server now has its own `CLAUDE_CONFIG_DIR`, and Long's Transcript is in it. The Host CLI under test is from before desktop 2fe7e57a, and that CLI finds a sub-agent's file only beside a parent in its Claude Code folder.
- The thread screen's Header has the sub-agent's name as the title, and the Pane (the Topic with its Session, or the Session) as the dim line. A long name cuts at its end. Gleb changed this in the review: before, the title was the Pane's and the dim line was "Sub-agent · <name>".
- The thread screen has no Composer, because a sub-agent does not read the Pane's input. Its rows start at the top, as desktop 05 has it, and older pages have no Markers.

**Open for Gleb.**

- The Pane's feed stops while the thread screen covers the Terminal Screen. So an Approval that comes then shows only after the user goes back.
- While older rows remain, the top of the chat keeps 44 points for the progress line. That keeps the row in view in place.
