# 03 Threads, older Entries and the whole Entry

Status: ready
Blocked by: 02
Review: **Gleb reviews before merge.** It adds a pushed thread screen and two taps (spec, interaction choice 6).

Spec: `../spec.md`. Decisions: mobile ADR 0040 (Host Read), 0041, 0034 (left edge goes back); proposal section 4. Contract: `conversation_entries`, "Opening a thread", `thread?`, `clipped?`. Contract problems 8 and 11 touch this PR.

## Depends on

- [ ] 02 is merged.
- [ ] Contract problem 8 (the shape of `conversation_entries`, and whole Entries over 16 MiB) has an answer from desktop 03. If it stays open, this PR asks for a whole Entry only when `clipped` is below 8 MiB, and shows "Too long to show on the phone · Open Terminal View" above that.
- [ ] A Host CLI with desktop 01, 02 and 03, for the live box.

## Files it edits

- [ ] New `src/chat/older-entries.ts`: the read of older Entries, `conversation_entries {conversation: <head id>, range}`, as a Host Read through `src/hooks/use-host-read.ts` (ADR 0040). It names the conversation id, not the Pane, so that a `/clear` between the ask and the answer cannot mix two conversations. A `head` reset cancels a read that runs.
- [ ] `src/chat/conversation-store.ts`: take older Entries in front of the ones it has, each index once.
- [ ] `src/components/chat-view.tsx`: when the oldest row it has appears and Entries before it exist, ask for the next older page. The progress line of the Host Read shows at the top. The rows on screen do not move: the list keeps the place of the row the user reads (`maintainVisibleContentPosition`). A failed read shows its reason with Try again at the top.
- [ ] `src/components/chat-rows.tsx`: a clipped Entry ends with "Show all · <size>". A thread row shows the sub-agent's name or type, its tool count when the Entry has one, and a chevron.
- [ ] New `src/components/whole-entry-sheet.tsx`: a sheet that reads one whole Entry (`conversation_entries` for one index, not clipped) as a Host Read, with the progress line, Try again, and Copy. It draws long text in pieces, so that 1 MB of text does not mount as one `Text`.
- [ ] New `src/app/chat-thread.tsx` and one `Stack.Screen` in `src/app/_layout.tsx`: a pushed screen that subscribes with the thread's conversation id in place of a Pane, and draws the same `ChatView` with its own scroll place. Its Header has the Pane's title and no view icon. The left edge goes back to the Terminal Screen (ADR 0034). It is read-only; any Approval shows on the Pane's feed (contract problem 11).
- [ ] `src/ssh/conversation-feed.ts`: follow a conversation by id as well as by Pane.
- [ ] `e2e/chat-view.sh`: new steps.
- [ ] `CONTEXT.md`: the thread row, "Show all", paging.
- [ ] Unit tests next to each file.

## The one change it builds

The user can read the whole conversation: older Entries on scroll up, one whole clipped Entry on a tap, and a sub-agent's own chat on a tap of its row.

## Result you see

Scroll to the top of a long chat: a progress line, then older messages come in above, and the row you read does not move. A long tool output ends with "Show all · 340 KB"; a tap opens it whole in a sheet. A row "Agent · Explore · 38 tool calls ›" opens the sub-agent's chat on its own screen. The left edge goes back.

## Verification

### Unit

- [ ] Paging: a store with Entries 600 to 799 asks for the range before 600, and adds them in front with no copy and no gap. A `head` reset while the read runs cancels it (the fake's `cancelled` list) and drops its answer.
- [ ] The read names `conversation: <head id>`, never the Pane.
- [ ] Whole Entry: the sheet asks once per tap, shows the progress line from the tap's render (ADR 0040), and Try again after a failure.
- [ ] A thread row's tap pushes `chat-thread` with the thread's conversation id.
- [ ] Log: no Entry text in any Log line, also for the whole Entry.

### Live

- [ ] Suite: `MUXIFY_E2E_MUXIFY=<desktop build> bash e2e/chat-view.sh` (through `e2e/sandbox.sh`). Host CLI: desktop 01, 02 and 03.
- [ ] Seed: a Claude Code Transcript of 1,000 Entries, made by `e2e/lib/transcript.sh` from the fixture's lines with new ids. One tool result is 400 KB. One `Task` call names a sub-agent whose own Transcript the suite also writes, where desktop 01 expects it.
- [ ] Pass when: (a) after a scroll to the top, Entry 0's text is on screen and the row that was on screen before the page came is still on screen; (b) a tap on "Show all" opens the sheet, and the sheet's last line is the last line of the 400 KB result; (c) a tap on the thread row opens a screen whose rows are the sub-agent Transcript's, and a left-edge swipe (`e2e/back-swipe.sh`'s gesture) is back on the Terminal Screen in the Chat View at the same place.

### Perf

- [ ] Metric: the longest main-thread hang while a page of older Entries mounts, and while the sheet draws the 400 KB Entry and a 1 MB Entry.
- [ ] Probe: the xctrace run of the spec during the steps above, Release build.
- [ ] Baseline on `master` first: open the same Pane in the Terminal View and scroll the Scrollback up by the same distance. Record the longest hang.
- [ ] Fails when: any hang is over 250 ms, or the place of the row in view moves by more than one row when a page mounts.

## Comments
