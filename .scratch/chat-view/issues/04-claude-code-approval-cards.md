# 04 Claude Code Approval cards and `answer`

Status: done (Gleb accepted on 2026-11-30, with the card at the bottom of the chat, a tap that acts at once while the keyboard is up, and the Composer's link to the terminal when no card comes)
Blocked by: 02, desktop 06 Approval rendezvous design, desktop 07 Claude Code tool Approvals, desktop 08 Claude Code question and plan Approvals
Review: **Gleb reviews before merge.** It adds answers from the phone that change what the Agent does (spec, interaction choices 7, 8 and 9).

Spec: `../spec.md`. Decisions: desktop ADR 0107, proposal D5, D10 and section 7b; mobile ADR 0020 and 0021 (Host Writes with a Request id). Contract: `approval`, `approval_closed`, `answer`, the Approval table. Contract problems 2, 6, 7 and 9 touch this PR.

## Depends on

- [x] 02 is merged. (6e51fb7 marks it done.)
- [x] desktop 06 has its ADR (how a waiting hook reaches the watchers) and desktop 07 is merged, so that a Host CLI build sends Claude Code Approvals. (ADR 0109; desktop 07, 08 and 08c accepted. Host CLI `muxify f8f3ce7b 1795998320`.)
- [x] Contract problems 6 (option behaviour), 7 (several questions), 9 (`request` and the refusal shape) and 2 (open Approvals in `head`) have answers. If 6 stays open, this PR cannot draw the cards with no code per Agent and must wait; do not map option ids by hand. If 7 stays open, use the read-only fallback in the spec. (All four are settled in contract v2.)

## Files it edits

- [x] `src/chat/conversation.ts`: parse `approval {id, kind, title, body, call, options, terminal}` and `approval_closed {id, by}`. An unknown `kind` shows the card read-only with "Answer in Terminal". (Also `effects`, `description`, `questions` and `Question.other` of contract v2; 3fc3737.)
- [x] `src/chat/conversation-store.ts`: open Approvals by id; `approval_closed` removes one; the list in `head` (problem 2) drops the ones not in it. The store links an Approval to its tool row by `call`. (Done except the last sentence: the card is at the bottom over the Status row, not under its tool row. See the Outcome.) Gleb chose the bottom place on 2026-11-30, so the card does not link to its tool row.
- [x] New `src/chat/answer.ts`: `answer {approval, option, text, request}` as a Host Write with a Request id, through `src/domain/host-write.ts` and `src/hooks/use-host-write.ts`, as `src/topics/host-write-request.ts` sends `environment` writes. A write that the Connections send again uses the same Request id (ADR 0021). A refusal for a closed Approval is not a failure: the card says "Answered in the terminal" (or "in the Chat View" for `by: chat`) and goes when `approval_closed` comes.
- [x] New `src/components/approval-card.tsx`: the card at the bottom of the chat, under the tool row it belongs to, and pinned above the Status row while it is open. It shows the kind (tool, question, plan), the title, the body (for a plan, the plan as markdown; for a tool, the command or the path), and one button per option. A tapped option shows its own `isPending` from the tap's render (ADR 0040). The other options are off until the answer ends. "Always…" needs a second tap within 4 s (interaction choice 7). An option that takes text opens the answer sheet (choice 8). The option `terminal` ("Approve in Terminal", "Answer in Terminal") sends the answer, then shows the Terminal View, where the dialog is (choice 9). With `terminal: live`, the card says "You can also answer in the terminal".
- [x] New `src/components/answer-text-sheet.tsx`: one text field and Send. The text never goes to the Log or the Draft store.
- [x] `src/components/chat-view.tsx`: draw the cards; scroll to an Approval when it comes and the user is at the bottom; a pill "Approval waiting ↓" when the user is scrolled up.
- [x] `src/app/terminal.tsx`: the switch to the Terminal View after an answer `terminal`; VoiceOver announces a new Approval once.
- [x] New `e2e/chat-approvals.sh`.
- [x] `CONTEXT.md`: the Approval card, its answers, "Always" and the text sheet.
- [x] New `docs/adr/0045-*.md`: the second tap on "Always", the text sheet in place of the Composer, and the switch after "… in Terminal".
- [x] Unit tests next to each file.

## The one change it builds

The user answers a Claude Code Approval from the Chat View: a tool permission (allow once, always with a second tap, deny with an optional message), a single choice question, and a plan ("Change the plan…" or "Approve in Terminal", D10).

## Result you see

Claude wants to run `rm -rf build`. In the chat, under the Bash row, a card "Allow Bash? rm -rf build" shows with "Allow once", "Always for rm…" and "Deny…". Tap "Allow once": the button spins, the card goes, and the tool row shows its result. At the Mac, the dialog went away at the same moment. A plan shows as formatted text with "Change the plan…" (a sheet for your text) and "Approve in Terminal", which shows the terminal with Claude's plan dialog. If you answer at the Mac first, the card goes.

## Verification

### Unit

- [x] Parse each Approval frame of the copied fixture (01's folder, extended by desktop 07).
- [x] The card draws exactly the options of the item, in order, with no code per Agent.
- [x] "Always": one tap sends nothing; a second tap within 4 s sends one `answer`; a second tap after 4 s arms it again.
- [x] An option with text opens the sheet; Send sends `text`; an empty required text is refused in the sheet.
- [x] `terminal`: one `answer {option: 'terminal'}`, then the view is the Terminal View.
- [x] A lost Connection during `answer`: the write is sent again once with the same `request` on the new Host Server; an unsure end shows the Host Write's Check row (ADR 0020).
- [x] A refused stale id gives "Answered in the terminal", not a failure.
- [x] `approval_closed by: terminal` removes the card while an answer runs, and the answer's late end changes nothing.
- [x] Log: the Approval's title, body and the answer text are in no Log line; the id, kind and option id are.

### Live

- [x] Suite: `MUXIFY_E2E_MUXIFY=<desktop build> bash e2e/chat-approvals.sh` (through `e2e/sandbox.sh`). Host CLI: desktop 01, 02, 03, 05 and 06. The suite does not run Claude Code. It runs the `PermissionRequest` hook that desktop 07 installs (from the desktop worktree's `extensions/claude/`), with `TMUX_PANE` of Pane A and a payload on stdin in the shape of the spike's `payloads.jsonl`, in the background, and reads its stdout.
- [x] Scenario and pass predicate:
  - [x] Tool: a `Bash` payload. Pass when the card shows within 2 s; after "Allow once", the hook prints `{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}` and exits 0, and the card is gone within 2 s.
  - [x] Deny with text: after "Deny…", text `SENTINEL-ANSWER`, Send, the hook prints `deny` with that message. The copied Log (`Copy log`) does not hold `SENTINEL-ANSWER`.
  - [x] Always: one tap leaves the hook waiting for 5 s; two taps make it print the decision that desktop 07 names for the chosen suggestion.
  - [x] Question: an `AskUserQuestion` payload with one question. A tap on a label makes the hook print `allow` with `updatedInput.answers` for that label.
  - [x] Plan: an `ExitPlanMode` payload. "Change the plan…" with text prints `deny` with the text. "Approve in Terminal" makes the hook exit with no decision, and the screen shows the Terminal View.
  - [x] Terminal first: the suite appends the tool result to the Transcript while the hook waits. Pass when the card goes within 2 s and the hook exits with no decision.
  - [x] Not watched: with the Pane in the Terminal View on the phone (and no other watcher), a new payload makes the hook exit at once with no decision.
- [x] One real-CLI check, by hand, as the spike ran it: a throwaway tmux server, Claude Code with the hooks of desktop 07 through `--settings`, one short prompt that asks for a harmless `touch`. Allow once from the phone. Pass when the file exists and the terminal dialog closed. This spends model tokens; run it once before merge. (Not proven. The one allowed run, `runs/claudem04-20261130-022202`, started Claude Code without `--permission-mode manual`, so it ran in auto mode: it made `m04` with no `PermissionRequest`, and no card showed. See the Outcome. The second run, `runs/claudem04b-20261130-164134`, had manual mode and got its `PermissionRequest`, but the hook ran a `muxify` with no `agent approval`, so no card showed. See "Second real run". The third run, `runs/claudem04c-20261130-171731`, gave the hook the sandbox's `muxify`: the card showed, "Allow once" on the phone made `m04c`, and the terminal dialog closed. See "Third real run".)

### Perf

- [x] Metric: the time from the hook's start to the card on screen, and from the tap to the hook's decision on stdout.
- [x] Probe: the suite logs the hook's start and end times, and polls `agent-device` for the card every 100 ms. Ten runs; give the worst.
- [x] Baseline on `master` first: the time from `tmux set -p @muxify_agent_status blocked` to the blocked mark on the Topic's card in the Title Sheet, with the same poll. It is the same link and the same Host Server.
- [x] Fails when: hook start to card is over 1.5 s, or over the baseline plus 500 ms; or tap to decision is over 1 s on the sandbox link. The card's mount must not make a main-thread hang over 250 ms (the xctrace probe of the spec).

## Comments

## Outcome

Done on 2026-11-30, on top of 6e51fb7, with the Host CLI `muxify f8f3ce7b 1795998320`.

- **Unit:** `pnpm test` gives 143 suites and 2386 tests, all pass. Lint gives 0 errors and 89 warnings, and `tsc --noEmit` gives the 2 errors of the base.
- **Live:** `e2e/chat-approvals.sh` passes all 9 steps through `e2e/sandbox.sh` in runs 13, 14 and 15 (`logs-m04/chat-approvals-*.log`). Run 15 has the final code and the traces. `e2e/chat-view.sh` passes on the same app.
- **Perf (10 runs, poll of one snapshot, about 230 ms):**
  - hook start to card: worst 279 ms;
  - tap to decision: worst 496 ms;
  - `master` baseline (Status blocked to the mark on the Topic card): worst 1392 ms;
  - three traced card mounts: no hang, longest main-thread streak 50 ms.
- **Screenshots** (iPhone 17): `approval-tool.png`, `approval-question.png`, `approval-plan-long.png` and `approval-text-sheet.png` in `~/.local/state/muxify-chat-view-impl/evidence-m04/`.
- **Bugs that the live suite found and fixed:**
  - The phone never asked to watch a Pane, so every hook ended at once. The React Compiler kept `watch` from the first render. The feed's `head` now decides it.
  - A hardware key went to the docked Composer while the Answer sheet was open.
  - The first tap on Send of the Answer sheet only closed the keyboard. The chat list now has `keyboardShouldPersistTaps="handled"`.
  - A long plan drew over the card's buttons. The box now clips.
  - VoiceOver did not read a pick's description.
- **Not done:**
  - The card is not under the tool row of its `call`. It is at the bottom, over the Status row.
  - The Thread Screen shows no cards.
  - The real Claude Code check is not proven (see Live).
- **Changes to the suite plan:**
  - The Log check reads the app's Log files in its container, not Copy log, so the run does not touch the Mac's clipboard, which the Simulator shares.
  - The sandbox's sshd now has its own HOME. Without it, the app's Host CLI install wrote the user's `~/.local/bin/muxify`.


## Review fixes (mobile 04fix)

Done on 2026-11-30, on top of cb7f031, with the same Host CLI. An independent review of 6e51fb7..cb7f031 found 8 defects. This section fixes findings 1, 2, 3, 5, 6 and 7. Finding 4 (`keyboardShouldPersistTaps="handled"`) goes to Gleb, and finding 8 is a note only.

- **1, a long plan cannot scroll (high).** The plan's `FlatList` was nested in the chat list. A nested list of the same direction draws a plain View, and `nestedScrollEnabled` has an effect on Android only. The list is now in `VirtualizedListContextResetter`, as React Native's Modal does it. So it is a top-level list with its own scroll view, and it still mounts only the pieces near its box. `@react-native/virtualized-lists` 0.86.3 is now a direct dependency. A first try with a ScrollView that mounted more pieces as the user scrolled worked, but it never unmounted a piece: each fling took longer, up to 18 s for the test tool, and the accessibility tree lost the plan.
  - Test: step 5 of `e2e/chat-approvals.sh` pans in the box until the last step shows in it, and fails when the card's title moves. On the base app, 150 swipes did not show the last step. On the fixed app, 11 or 12 pans do. A unit test checks that the box has its own scroll view and mounts only the first pieces.
- **2, a second tap in one render sends its pick with the first tap's end (medium).** `answer()` now asks `HostWrites.busy`, which reads the write as the last send left it, not the render's state. The attempt holds its own pick, intent and `then`. Test: two taps in one render send one `answer`, with the first pick, and run only the first `then`.
- **3, `then` runs on every end (low).** `then` runs only when the Host took the answer or said the Approval closed (`answered`, `stale`). A failure or an unsure end keeps the Chat View, with the failure line or Check. Check of an unsure "Approve in Terminal" that won also shows the Terminal View. Tests: a failed "Approve in Terminal" does not switch the view; Check that finds it won does.
- **5, `unknown` locks the card (low).** Desktop's watcher says `unknown` when it has no connection for the Approval and no record that it ended (`ApprovalRendezvous.answer`), and the feed says it when it has no watcher. A Host Server whose watcher has not found the hook yet, for example after a reconnect, says it while the Approval is open. So the card stays open: it says "Not answered: the Host does not have this Approval now. Try again, or answer in the terminal.", and the next answer gets a new Request id. When the Approval did close, its `approval_closed` removes the card. Test: an `unknown` refusal shows the line, and a second tap sends again.
- **6, no spinner on question cards (low).** The card keeps the control whose tap sent the answer, when `answer()` says that it went. That control spins from the tap's render: an option, a label, "Other…" or "Send answers". Tests: a tapped label and "Send answers" spin until the end.
- **7, `closedByLine` was dead code.** Removed.
- **Unit:** `pnpm test` gives 143 suites and 2393 tests, all pass. Lint gives 0 errors and 89 warnings, and `tsc --noEmit` gives the 2 errors of the base (`logs-m04fix/`).
- **Live:** `e2e/chat-approvals.sh` passes all 9 steps on the final code in runs 5 and 6 (`logs-m04fix/chat-approvals-5.log`, `-6.log`). Hook start to card: worst 275 ms and 582 ms. Tap to decision: worst 490 ms and 826 ms. The snapshot of run 6 took 569 ms, against 242 ms in run 5, so the poll adds more time there.
- **Perf of the long plan's mount:** the suite now traces it as `plan-long.trace`. In runs 3 to 6, which have the list in the Resetter, `trace-summary.py` gives one hang of 266 to 421 ms in 3 of the 4 traces. Its main-thread samples are in `-[RCTParagraphComponentView accessibilityElements]` and in the text layout of its accessibility provider, from a run-loop Source1: a read of the accessibility tree by the test tool's snapshot. Outside the hang, the main thread worked for about 80 ms. The summary does not count it as the test tool's because the XCTest frames are not symbolicated in these traces. The base app (cb7f031) has the same hang, 396 ms with the same frames (`logs-m04fix/chat-approvals-base-trace.log`), so the fix did not add it. The tool card mounts have no hang. Not proven: whether VoiceOver, which reads the same tree, stops the main thread for as long.
- **Screenshot:** `approval-plan-long-end.png` (the long plan scrolled to step 1999) in `~/.local/state/muxify-chat-view-impl/evidence-m04fix/`.

## Second real run (mobile 04b)

Done on 2026-11-30, on 0d10f75 with the app `apps-m04fix/m04fix.app`, the Host CLI `muxify f8f3ce7b 1795998320` in the sandbox, and Claude Code 2.1.332. Gleb allowed this one run. Folder: `~/.local/state/muxify-chat-view-impl/runs/claudem04b-20261130-164134/`.

- **How it ran:** `e2e/sandbox.sh` with its own tmux server. Claude Code started through `claude-personal` (`vakhter run -- claude`) with `--permission-mode manual`, `--setting-sources project,local` and the hooks of desktop 07 through `--settings`. The wrapper ran under `zsh -f`, so `~/.zshenv` did not change the PATH of Claude Code itself. One prompt: "Run `touch m04b` with Bash in the current folder. Do nothing else."
- **Before the run:** a check with no Claude Code (`precheck2.log`) and the run itself showed that the app's Host CLI install went to the sandbox's HOME, and `~/.local/bin/muxify` did not change.
- **What the run proved:**
  - Manual mode works: the screen said "manual mode on", and Claude Code sent a `PermissionRequest` for `touch m04b` (`hooks/*.payload.json`). Its `permission_suggestions` were `addDirectories` and `setMode acceptEdits`.
  - The Chat View showed the prompt, the Bash row ("running") and the Status blocked. The Composer said "Answer the Approval first".
- **What the run did not prove:** no card showed in 180 s (`shots/fail-card.png`). The hook ended 56 ms after its start, with status 0 and no output. So the terminal dialog kept the Approval ("Do you want to proceed?", `nocard-screen.txt`), and `m04b` was not made. No tap was possible, so there is no time from the tap to the decision, and no check that the dialog closes.
- **Cause (a gap in the test set-up, not in the app):** the hook ran `~/.local/bin/muxify` (`c85a825 1796038303`, from `master`), not the sandbox's stub. That build has no `agent approval`: it prints its usage and exits 2, so `muxify-approval.sh` exits 0 with no decision. `zsh -c` reads `~/.zshenv`, which puts `~/.local/bin` before the stub on the PATH (checked by hand). Claude Code reads `CLAUDE_CODE_SHELL` and so starts commands through a shell, and the user's shell is zsh. That Claude Code starts its hooks through zsh is not proven: the wrapper did not keep the hook's PATH. `e2e/chat-approvals.sh` does not see this gap, because it starts the hook from a bash with the sandbox's PATH.
- **For the next run:** give the hook the Host CLI with `agent approval`, for example a `--settings` hook command that names the sandbox's stub, or `CLAUDE_CODE_SHELL=/bin/sh`. Keep the hook's PATH and `command -v muxify` in the wrapper's files.
- **Writes outside the run folder:** `~/.claude.json` (the trust of the run's project), `~/.claude/history.jsonl` (the prompt), the Transcript `~/.claude/projects/-Users-glebglazov--local-state-muxify-chat-view-impl-runs-claudem04b-20261130-164134-project/b27d322d-….jsonl`, a `~/.claude/telemetry/1p_failed_events.b27d322d-….json`, `.claude.json` backups, the vakhter audit log, and `~/.agent-device/` sessions. The app on the iPhone 17 simulator is now `m04fix.app` in place of `base.app`.

## Blocked with no card (mobile 04c, Gleb's choice B)

Done on 2026-11-30, on top of 8a69571. Gleb chose B on the review page: Send stays off, and the Composer's line is the way to the terminal.

- **The problem:** the Status `blocked` turns Send off before the card comes, and that is correct. But when the hook fails (the second real run), no card comes, and the Chat View had no way to the Approval.
- **The change:** `src/chat/send-off.ts` names where the open Approval is: `none`, `coming` (Status `blocked`, the card can still come), `card` (a card is open) or `terminal` (Status `blocked` with no card for 2 s). `src/hooks/use-send-off.ts` counts the 2 s from the moment the phone sees the Status `blocked` with no card, and starts again on a card, a new Status or a Pane change. In `coming` and `card`, the line is "Answer the Approval first". In `terminal`, it is "The Approval is in the terminal · Answer in Terminal", and a tap on it shows the Terminal View of the Pane, by the same switch as "… in Terminal" on a card. Send stays off in each of the three: the Agent's dialog is live in the terminal, and a Send would paste text and press Enter into it.
- **Why 2 s:** the limit from the hook's start to the card is 1.5 s (the worst live time is 582 ms), and the other 0.5 s is for the gap between the Status and the hook's start. The count starts when the phone sees the state, not when the Status began, so a Chat View that opens late gets the live hook's card first.
- **Unit:** `send-off.test.ts` (the four places and their lines), `use-send-off.test.tsx` (the line changes after exactly 2 s, a card in time or late puts the card line back, a Status other than `blocked` turns Send on, each new `blocked` and each Pane change counts again), and `composer-panel.test.tsx` (Send off and a tap on the line calls the switch, with no Send and the Draft kept). `pnpm test` gives 144 suites and 2404 tests, all pass. Lint gives 0 errors and 89 warnings, and `tsc --noEmit` gives the 2 errors of the base (`logs-m04c/`).
- **Live:** `e2e/chat-approvals.sh` has a new step 10: with no hook, `@muxify_agent_status blocked` shows "Answer the Approval first", then the line to the terminal (2908 ms after the Status, with a snapshot of 275 ms), no card, and a tap on the line shows the Terminal View. All 10 steps pass (`logs-m04c/chat-approvals-1.log`), on the app `apps-m04c/m04c.app` (the JS of this change in the native build of m04). Hook start to card: worst 373 ms. Tap to decision: worst 528 ms.
- **Screenshot:** `composer-in-terminal.png` in `~/.local/state/muxify-chat-view-impl/evidence-m04c/`.

## Third real run (mobile 04c)

Done on 2026-11-30, on 0f22397 with the app `apps-m04c/m04c.app` (the JS of 0f22397 in the native build of m04), the Host CLI `muxify f8f3ce7b 1795998320` in the sandbox, and Claude Code 2.1.332. Gleb allowed this one run. Folder: `~/.local/state/muxify-chat-view-impl/runs/claudem04c-20261130-171731/`.

- **How it ran:** as the second run (`e2e/sandbox.sh`, `claude-personal` under `zsh -f`, `--permission-mode manual`, `--setting-sources project,local`, the hooks of desktop 07 through `--settings`), with one change. The `PermissionRequest` hook command is `PATH="<run>/bin:$PATH" sh <run>/approval-wrap.sh`, and `<run>/bin/muxify` links to the sandbox's stub. The wrapper keeps the hook's PATH, `command -v muxify` and its link target (`hooks/*.env`). One prompt: "Run `touch m04c` with Bash in the current folder. Do nothing else."
- **Before Claude Code started:** the exact hook command, run by hand under `zsh -c` (which reads `~/.zshenv`), found `<run>/bin/muxify`, which links to the sandbox's stub (`precheck/`). `agent approval --help` of the test copy exits 0.
- **What the run proved:**
  - The card "Allow Bash: touch m04c?" showed with "Allow once", "Always allow…", "Deny…" and "Answer in Terminal", and the terminal showed "Do you want to proceed?" at the same time. `m04c` did not exist before the tap.
  - A tap on "Allow once" made the hook print `allow` and exit 0. The terminal dialog closed, the card went, and `m04c` was made. The terminal says "Allowed by PermissionRequest hook", and the Status became `done`.
  - The hook's PATH in the real run starts with `<run>/bin`, then `~/.local/bin`, then the sandbox's `bin`. So Claude Code starts its hooks through a shell that reads `~/.zshenv`, as the second run's record supposed. The PATH in the hook command is what put the test copy first.
- **Times (one run):**
  - hook start to card seen: 245 ms (limit 1.5 s). The poll is one snapshot, about 275 ms, so the card was on the screen by then or before.
  - tap to the hook's decision: 503 ms (limit 1 s).
  - tap to the dialog text gone from the terminal: 731 ms (a capture of the Pane every 100 ms).
- **Screenshots:** `shots/card.png` (the card), `shots/after.png` (after the tap) and `shots/chat-before.png` in the run folder. Terminal text: `dialog-screen.txt`, `after-tap-screen.txt` and `end-screen.txt`.
- **`~/.local/bin/muxify`:** the same before, during and after the run (`1796048050 14882312`): the app's Host CLI install went to the sandbox's HOME. Note: this file now has `agent approval` (its `--help` exits 0). It changed after the second run's record, before this run, and not by this run.
- **Writes outside the run folder and the worktree:** `~/.claude.json` (the trust of the run's project) and one new `.claude.json` backup in `~/.claude/backups/`; `~/.claude/history.jsonl` (the prompt); the Transcript `~/.claude/projects/-Users-glebglazov--local-state-muxify-chat-view-impl-runs-claudem04c-20261130-171731-project/7db98b6b-….jsonl`; a `~/.claude/telemetry/1p_failed_events.7db98b6b-….json`; `~/.claude/policy-limits.json*` and `~/.claude/remote-settings.json*` (Claude Code's start, or another session of the user); the vakhter audit log (`829006` bytes after, `823525` before); `~/.agent-device/` (sessions, the runner and its device claim). The app on the iPhone 17 simulator is now `m04c.app`. The sandbox's tmux server, sshd and folder are gone, and no process of the run is left.
