# 05 Codex Approvals and the Terminal View bar

Status: ready
Blocked by: 04, desktop 09 Codex Approvals
Review: **Gleb reviews before merge.** It adds a bar over the Terminal View and answers that hold a Codex terminal (proposal D11).

Spec: `../spec.md`. Decisions: desktop ADR 0107 (Codex), proposal D11 and section 7b; mobile ADR 0043 (the bar's words). Contract: the Codex column of the Approval table, `terminal: blocked`, `approval_closed by: interrupt`. Contract problem 3 touches this PR.

## Depends on

- [ ] 04 is merged.
- [ ] desktop 09 is merged, so that a Host CLI build sends Codex Approvals and a Codex question.
- [ ] Contract problem 3 (`watch: false`) has an answer. Without it, the phone's Terminal View cannot learn of an Approval that another app's Chat View holds, and the bar shows only in the case where this phone's own Chat View held it just before the switch. If it stays open, build the Codex cards and leave the bar out, and say so in the PR body and in `## Comments`.

## Files it edits

- [ ] `src/components/approval-card.tsx`: with `terminal: blocked`, the card says "The terminal waits for this answer". A Codex question (one option `terminal`) is read-only: the question, its choices as text, and "Answer in Terminal", which shows the Terminal View. `approval_closed by: interrupt` removes the card and the chat shows the "aborted" marker that the feed sends.
- [ ] `src/hooks/use-conversation.ts` and `src/ssh/conversation-feed.ts`: while the Terminal View shows an Agent Pane, follow the feed with `watch: false`; while the Chat View shows it, with `watch: true`. A switch subscribes again with the cursor (cheap, ADR 0031 style), so the Host Server knows at once that no Chat View of this phone shows the Pane.
- [ ] New `src/components/approval-bar.tsx`: one line over the top of the Surface, "Approval open in the Chat View · Answer here", in the Banner's look. "Answer here" sends `answer {option: 'terminal'}` through `src/chat/answer.ts`, and the bar shows its `isPending` until `approval_closed`. The bar shows only for an open Approval with `terminal: blocked` on the active Pane.
- [ ] `src/app/terminal.tsx`: place the bar in `surfaceArea` over the Surfaces, under the Cover.
- [ ] `e2e/chat-approvals.sh`: Codex steps.
- [ ] `CONTEXT.md`: the bar, the read-only Codex question.
- [ ] Unit tests next to each file.

## The one change it builds

The user answers a Codex tool Approval from the Chat View, sees a Codex question read-only, and can give a held Codex Approval back to the terminal from the Terminal View.

## Result you see

Codex wants to run `touch c3`. The card shows "Allow" and "Deny", and says the terminal waits. Tap "Allow": the command runs. Codex asks "Which colour?": the card shows the question and "Answer in Terminal", which shows the terminal, where the question is under "Queued follow-up inputs". When the Mac's Chat View holds a Codex Approval and the phone shows the same Pane's terminal, a bar says "Approval open in the Chat View · Answer here"; a tap on "Answer here" gives the dialog to the terminal in about 1 s.

## Verification

### Unit

- [ ] A Codex tool item draws "Allow" and "Deny" from its options, and the "terminal waits" line from `terminal: blocked`.
- [ ] A Codex question draws no answer button except "Answer in Terminal".
- [ ] The view switch changes `watch` and subscribes again with the cursor; it does not empty the store.
- [ ] The bar shows only for `terminal: blocked` on the active Pane, and only in the Terminal View. "Answer here" sends one `answer {option: 'terminal'}`.
- [ ] `approval_closed by: interrupt` removes the card and the bar.
- [ ] Log: as in 04.

### Live

- [ ] Suite: `MUXIFY_E2E_MUXIFY=<desktop build> bash e2e/chat-approvals.sh codex` (through `e2e/sandbox.sh`). Host CLI: desktop 01, 02, 03, 05 and 07. A Pane runs `sleep` linked as `codex`; the suite writes the Codex report file and copies `codex-0.162.1.jsonl` as its rollout. The suite runs the Codex `PermissionRequest` hook of desktop 09 with a payload in the shape of the spike's (`session_id`, `turn_id`, `tool_name: Bash`, `tool_input.command`), and reads its stdout.
- [ ] Scenario and pass predicate:
  - [ ] Allow: the card shows within 2 s; "Allow" makes the hook print `allow`.
  - [ ] Deny: the hook prints `deny`.
  - [ ] Bar: a second watcher holds the Approval: the suite runs a `muxify server` client of its own that subscribes with `watch: true` (as the Mac would). The phone shows the Pane's Terminal View. Pass when the bar shows within 2 s; "Answer here" makes the hook exit with no decision within 1 s, and the bar goes.
  - [ ] Switch: the phone shows the Chat View with the card, and no other watcher. A tap on `>_` makes the hook exit with no decision within 1 s (the phone no longer watches).
  - [ ] Question: a `request_user_input_async` `PreToolUse` payload. The card is read-only; the hook does not wait (it exits at once).
- [ ] One real-CLI check, by hand: a throwaway tmux server, Codex with the trusted `hooks.json` hook of desktop 09 (the spike ran it with `--dangerously-bypass-hook-trust`, `-a on-request`, `-c approvals_reviewer="user"`; follow desktop 09's way). One short prompt for a harmless `touch`. Allow from the phone. Pass when the file exists. Then once more, and tap `>_` on the phone: pass when the Codex dialog shows in the terminal within about 1 s. This spends model tokens.

### Perf

- [ ] Metric: the time from "Answer here" (and from the `>_` tap) to the hook's exit.
- [ ] Probe: the suite's hook log times, ten runs, the worst.
- [ ] Baseline on `master` first: the round trip of a `ping` on the same sandbox link (the `e2e/host-server.test.ts` ping), as the least a request can take.
- [ ] Fails when: tap to hook exit is over 1 s, or over the ping baseline plus 500 ms. The bar's mount must not make a main-thread hang over 100 ms on the Terminal View (xctrace probe of the spec).

## Comments
