# 05 Codex Approvals and the Terminal View bar

Status: built; the real Codex check waits for Gleb (see Outcome)
Blocked by: 04, desktop 09 Codex Approvals
Review: **Gleb reviews before merge.** It adds a bar over the Terminal View and answers that hold a Codex terminal (proposal D11).

Spec: `../spec.md`. Decisions: desktop ADR 0107 (Codex), proposal D11 and section 7b; mobile ADR 0043 (the bar's words). Contract: the Codex column of the Approval table, `terminal: blocked`, `approval_closed by: interrupt`. Contract problem 3 touches this PR.

## Depends on

- [x] 04 is merged. (Accepted; this branch builds on it.)
- [x] desktop 09 is merged, so that a Host CLI build sends Codex Approvals and a Codex question. (Accepted. The suite uses the Debug app CLI of the desktop worktree at 023fdfb1, `muxify dev 0`, which has `agent approval --agent codex`.)
- [x] Contract problem 3 (`watch: false`) has an answer. Without it, the phone's Terminal View cannot learn of an Approval that another app's Chat View holds, and the bar shows only in the case where this phone's own Chat View held it just before the switch. If it stays open, build the Codex cards and leave the bar out, and say so in the PR body and in `## Comments`. (Settled in contract v2: `subscribe {conversation: {…, watch}}`.)

## Files it edits

- [x] `src/components/approval-card.tsx`: with `terminal: blocked`, the card says "The terminal waits for this answer". A Codex question (one option `terminal`) is read-only: the question, its choices as text, and "Answer in Terminal", which shows the Terminal View. `approval_closed by: interrupt` removes the card and the chat shows the "aborted" marker that the feed sends.
- [x] `src/hooks/use-conversation.ts` and `src/ssh/conversation-feed.ts`: while the Terminal View shows an Agent Pane, follow the feed with `watch: false`; while the Chat View shows it, with `watch: true`. A switch subscribes again with the cursor (cheap, ADR 0031 style), so the Host Server knows at once that no Chat View of this phone shows the Pane.
- [x] New `src/components/approval-bar.tsx`: one line over the top of the Surface, "Approval open in the Chat View · Answer here", in the Banner's look. "Answer here" sends `answer {option: 'terminal'}` through `src/chat/answer.ts`, and the bar shows its `isPending` until `approval_closed`. The bar shows only for an open Approval with `terminal: blocked` on the active Pane.
- [x] `src/app/terminal.tsx`: place the bar in `surfaceArea` over the Surfaces, under the Cover.
- [x] `e2e/chat-approvals.sh`: Codex steps.
- [x] `CONTEXT.md`: the bar, the read-only Codex question.
- [x] Unit tests next to each file.

## The one change it builds

The user answers a Codex tool Approval from the Chat View, sees a Codex question read-only, and can give a held Codex Approval back to the terminal from the Terminal View.

## Result you see

Codex wants to run `touch c3`. The card shows "Allow" and "Deny", and says the terminal waits. Tap "Allow": the command runs. Codex asks "Which colour?": the card shows the question and "Answer in Terminal", which shows the terminal, where the question is under "Queued follow-up inputs". When the Mac's Chat View holds a Codex Approval and the phone shows the same Pane's terminal, a bar says "Approval open in the Chat View · Answer here"; a tap on "Answer here" gives the dialog to the terminal in about 1 s.

## Verification

### Unit

- [x] A Codex tool item draws "Allow" and "Deny" from its options, and the "terminal waits" line from `terminal: blocked`.
- [x] A Codex question draws no answer button except "Answer in Terminal".
- [x] The view switch changes `watch` and subscribes again with the cursor; it does not empty the store.
- [x] The bar shows only for `terminal: blocked` on the active Pane, and only in the Terminal View. "Answer here" sends one `answer {option: 'terminal'}`.
- [x] `approval_closed by: interrupt` removes the card and the bar.
- [x] Log: as in 04.

### Live

- [x] Suite: `MUXIFY_E2E_MUXIFY=<desktop build> bash e2e/chat-approvals.sh codex` (through `e2e/sandbox.sh`). Host CLI: desktop 01, 02, 03, 05 and 07. A Pane runs `sleep` linked as `codex`; the suite writes the Codex report file and copies `codex-0.162.1.jsonl` as its rollout. (Built as: a fake `codex` program built with `cc`, the status hook of desktop 09 for the report, and a copy of `codex-0.170.0.jsonl`, the rollout that desktop 09 pins.) The suite runs the Codex `PermissionRequest` hook of desktop 09 with a payload in the shape of the spike's (`session_id`, `turn_id`, `tool_name: Bash`, `tool_input.command`), and reads its stdout.
- [x] Scenario and pass predicate:
  - [x] Allow: the card shows within 2 s; "Allow" makes the hook print `allow`.
  - [x] Deny: the hook prints `deny`.
  - [x] Bar: a second watcher holds the Approval: the suite runs a `muxify server` client of its own that subscribes with `watch: true` (as the Mac would). The phone shows the Pane's Terminal View. Pass when the bar shows within 2 s; "Answer here" makes the hook exit with no decision within 1 s, and the bar goes.
  - [x] Switch: the phone shows the Chat View with the card, and no other watcher. A tap on `>_` makes the hook exit with no decision within 1 s (the phone no longer watches).
  - [x] Question: a `request_user_input_async` `PreToolUse` payload. The card is read-only; the hook does not wait (it exits at once).
- [ ] One real-CLI check, by hand: a throwaway tmux server, Codex with the trusted `hooks.json` hook of desktop 09 (the spike ran it with `--dangerously-bypass-hook-trust`, `-a on-request`, `-c approvals_reviewer="user"`; follow desktop 09's way). One short prompt for a harmless `touch`. Allow from the phone. Pass when the file exists. Then once more, and tap `>_` on the phone: pass when the Codex dialog shows in the terminal within about 1 s. This spends model tokens. (Not run: it waits for Gleb's sign-in to a fresh Codex home. The script is ready; see Outcome.)

### Perf

- [x] Metric: the time from "Answer here" (and from the `>_` tap) to the hook's exit.
- [x] Probe: the suite's hook log times, ten runs, the worst.
- [x] Baseline on `master` first: the round trip of a `ping` on the same sandbox link (the `e2e/host-server.test.ts` ping), as the least a request can take.
- [x] Fails when: tap to hook exit is over 1 s, or over the ping baseline plus 500 ms. The bar's mount must not make a main-thread hang over 100 ms on the Terminal View (xctrace probe of the spec).

## Comments

## Outcome

Done on 2026-11-30, on top of 7b2b742, with the Host CLI of the desktop worktree's Debug app (`muxify dev 0`, desktop HEAD 023fdfb1).

- **Commits:** 4281f30 (the pinned Codex frames), 71ceb2f (the Codex card), 11e6d38 (the watch switch test), 452ca40 (the Approval bar), f4a0e14 (the sandbox fix), f09cc53 (the e2e suite), and this file with CONTEXT.md.
- **Unit:** `pnpm test` gives 145 suites and 2416 tests, all pass (base: 144 and 2404). Lint gives 0 errors and 89 warnings, and `tsc --noEmit` gives the 2 errors of the base.
- **Code:**
  - The card reads `terminal: blocked` and says "The terminal waits for this answer". A card whose options all go to the terminal, with no questions, is read-only. Only a tool card's body uses the mono font.
  - After a won "Answer in Terminal" that leaves the card open (a Codex question stays open until the terminal answers), the card says "The terminal has this Approval now. Answer it there.", and a second tap only shows the Terminal View. It sends no second answer.
  - `approval_closed by: interrupt` needed no new code: the store removes the Approval, and the feed's `aborted` marker draws.
  - The bar (`src/components/approval-bar.tsx`) shows in the Terminal View for the first open Approval with `terminal: blocked` and an option `to_terminal`. "Answer here" sends that option through `useApprovalAnswers`. No code names an Agent.
  - The watch switch was already in `use-conversation.ts`; a new test pins it.
  - `src/chat/send-off.ts` needed no change: a Codex tool card and a read-only question give `card`, and the Composer says "Answer the Approval first". After the interrupt (Status done, no Approval) it gives `none`, and Send is on again (suite step C4).
- **Live:** `bash e2e/chat-approvals.sh codex` passes all 7 steps (`logs-m05/e2e-codex-5.log`), on `apps-m05/m05.app` (this branch's JS in the native build of m04).
  - C1 tool: card in 368 ms; "Allow" prints allow. C2: deny with the text. C3 question: card in 447 ms, the status hook took 89 ms, no hook waits, "Answer in Terminal" shows the Terminal View with no bar, the card that stays says the terminal has it, and a second tap only switches. C4 interrupt: the card went 599 ms after it, "aborted" shows under the prompt, Send is on. C7: the Log has the answers' lines and no title, body or typed text.
  - The 04 Claude Code suite passes all 10 steps on the same app (`logs-m05/e2e-claude-2.log`): hook start to card worst 381 ms, tap to decision worst 522 ms.
- **Perf (10 runs each):**
  - ping baseline of a `muxify server` on the sandbox Host: worst 0.3 ms, so the limit is 500 ms.
  - hook start to bar on screen: worst 347 ms (limit 2 s).
  - "Answer here" to hook exit, from the app's Log line of the answer: worst 39 ms. From the start of the runner's press: worst 749 ms.
  - Terminal View icon to hook exit, from the app's Log line of the switch: worst 32 ms. From the start of the press: worst 801 ms.
  - The suite takes the tap's time from the app's Log, because `agent-device press` spends about 500 ms before the tap lands (04's "tap to decision" had the same cost). The press times stay under 1 s, but they are over ping + 500 ms.
  - three traced bar mounts on the Terminal View: no hang, longest main-thread streak 45 ms (limit 100 ms).
  - the bar was not on the first snapshot after the switch in any of 10 runs, so this phone's own Chat View does not flash the bar.
- **Screenshots** (iPhone 17) in `~/.local/state/muxify-chat-view-impl/evidence-m05/`: `codex-tool-card.png`, `codex-question-card.png`, `codex-question-terminal.png`, `codex-question-handed.png`, `codex-aborted.png`, `answer-here-bar.png`; traces in `traces/`.
- **A bug the suite found, fixed in `e2e/sandbox.sh`:** the Host Server takes its home from the account (`NSHomeDirectory()`), not from `HOME`, so in the sandbox it read Codex rollouts from the user's `~/.codex/sessions`. The fixture's conversation id is a real one, so the first runs showed the user's real rollout in the sandbox app, and appends to the fixture copy never showed. The sshd and the sandbox's commands now set `CODEX_HOME` to the sandbox's `home/.codex`. Desktop should take `HOME` in `HostServerContext` as its other CLI verbs do; that is a desktop change, not made here.
- **Not proven:**
  - The real Codex CLI. The script `~/.local/state/muxify-chat-view-impl/probe-m05/probe.py` is ready and not run. Its cases: `tool` (Allow from the phone), `switch` (the `>_` tap gives the dialog), `ask` (read-only card, "Answer in Terminal", then Esc), `here` (a second client holds the Approval; "Answer here" on the phone gives the dialog, 3 runs). Sign in first: `mkdir -p ~/.local/state/muxify-chat-view-impl/probe-m05/codex-login && CODEX_HOME=~/.local/state/muxify-chat-view-impl/probe-m05/codex-login codex login`. The command that runs it is in the script's header.
  - That the Codex terminal shows its dialog after "Answer here": the suite runs the hook, not Codex, so it sees only the hook's exit.
  - The bar when the Mac app, not a `muxify server` client, holds the Approval.

### The bar's look (option A, accepted by Gleb)

In `answer-here-bar.png` the terminal text showed through the bar's glass, and the label took two lines. Option A is built:

- **Code:** the Banner has a `shape`: a `card` is glass with a two-line title, as before; a `bar` is solid in the palette's `rowSurface` with its `separator` edge, its title takes one line and ends in "…", and its action does not shrink. The Approval bar is a `bar`. Its place (over the top rows of the Terminal View, under the Header), its accessibility label, its testIDs and its behaviour do not change.
- **Unit:** a new test: on a phone with Liquid Glass the bar draws no glass, has the row colour behind it, and its title has one line. It fails on 24435a1. `pnpm test` gives 145 suites and 2417 tests, all pass. Lint gives 0 errors and 89 warnings, and `tsc --noEmit` gives the 2 errors of the base.
- **Live:** `bash e2e/chat-approvals.sh codex` passes all 7 steps in light and in dark, on `apps-m05/m05a.app` (this JS in the native build of m04; `logs-m05/e2e-codex-bar-a-light.log`, `logs-m05/e2e-codex-bar-a-dark.log`). C5 now also checks that the Pane's size is the same before the bar and while it shows, and it writes three lines as wide as the Pane into the top rows for one more screenshot. Hook start to bar: worst 368 ms (dark) and 528 ms (light). "Answer here" to hook exit from the app's Log line: worst 27 ms and 33 ms. From the start of the runner's press, one light run took 1268 ms; the other 29 runs were under 850 ms. That is the runner's press time, as in the first runs.
- **Screenshots** (iPhone 17) in `~/.local/state/muxify-chat-view-impl/evidence-m05/`: `bar-a-light.png`, `bar-a-dark.png`, and `bar-a-light-wide.png`, `bar-a-dark-wide.png` with Pane-wide lines under the bar. No terminal text shows through the bar, and the label is "Approval open in the Chat Vi…" with "Answer here" in full.
