# 04 Claude Code Approval cards and `answer`

Status: ready
Blocked by: 02, desktop 06 Approval rendezvous design, desktop 07 Claude Code tool Approvals, desktop 08 Claude Code question and plan Approvals
Review: **Gleb reviews before merge.** It adds answers from the phone that change what the Agent does (spec, interaction choices 7, 8 and 9).

Spec: `../spec.md`. Decisions: desktop ADR 0107, proposal D5, D10 and section 7b; mobile ADR 0020 and 0021 (Host Writes with a Request id). Contract: `approval`, `approval_closed`, `answer`, the Approval table. Contract problems 2, 6, 7 and 9 touch this PR.

## Depends on

- [ ] 02 is merged.
- [ ] desktop 06 has its ADR (how a waiting hook reaches the watchers) and desktop 07 is merged, so that a Host CLI build sends Claude Code Approvals.
- [ ] Contract problems 6 (option behaviour), 7 (several questions), 9 (`request` and the refusal shape) and 2 (open Approvals in `head`) have answers. If 6 stays open, this PR cannot draw the cards with no code per Agent and must wait; do not map option ids by hand. If 7 stays open, use the read-only fallback in the spec.

## Files it edits

- [ ] `src/chat/conversation.ts`: parse `approval {id, kind, title, body, call, options, terminal}` and `approval_closed {id, by}`. An unknown `kind` shows the card read-only with "Answer in Terminal".
- [ ] `src/chat/conversation-store.ts`: open Approvals by id; `approval_closed` removes one; the list in `head` (problem 2) drops the ones not in it. The store links an Approval to its tool row by `call`.
- [ ] New `src/chat/answer.ts`: `answer {approval, option, text, request}` as a Host Write with a Request id, through `src/domain/host-write.ts` and `src/hooks/use-host-write.ts`, as `src/topics/host-write-request.ts` sends `environment` writes. A write that the Connections send again uses the same Request id (ADR 0021). A refusal for a closed Approval is not a failure: the card says "Answered in the terminal" (or "in the Chat View" for `by: chat`) and goes when `approval_closed` comes.
- [ ] New `src/components/approval-card.tsx`: the card at the bottom of the chat, under the tool row it belongs to, and pinned above the Status row while it is open. It shows the kind (tool, question, plan), the title, the body (for a plan, the plan as markdown; for a tool, the command or the path), and one button per option. A tapped option shows its own `isPending` from the tap's render (ADR 0040). The other options are off until the answer ends. "Always…" needs a second tap within 4 s (interaction choice 7). An option that takes text opens the answer sheet (choice 8). The option `terminal` ("Approve in Terminal", "Answer in Terminal") sends the answer, then shows the Terminal View, where the dialog is (choice 9). With `terminal: live`, the card says "You can also answer in the terminal".
- [ ] New `src/components/answer-text-sheet.tsx`: one text field and Send. The text never goes to the Log or the Draft store.
- [ ] `src/components/chat-view.tsx`: draw the cards; scroll to an Approval when it comes and the user is at the bottom; a pill "Approval waiting ↓" when the user is scrolled up.
- [ ] `src/app/terminal.tsx`: the switch to the Terminal View after an answer `terminal`; VoiceOver announces a new Approval once.
- [ ] New `e2e/chat-approvals.sh`.
- [ ] `CONTEXT.md`: the Approval card, its answers, "Always" and the text sheet.
- [ ] New `docs/adr/0044-*.md`: the second tap on "Always", the text sheet in place of the Composer, and the switch after "… in Terminal".
- [ ] Unit tests next to each file.

## The one change it builds

The user answers a Claude Code Approval from the Chat View: a tool permission (allow once, always with a second tap, deny with an optional message), a single choice question, and a plan ("Change the plan…" or "Approve in Terminal", D10).

## Result you see

Claude wants to run `rm -rf build`. In the chat, under the Bash row, a card "Allow Bash? rm -rf build" shows with "Allow once", "Always for rm…" and "Deny…". Tap "Allow once": the button spins, the card goes, and the tool row shows its result. At the Mac, the dialog went away at the same moment. A plan shows as formatted text with "Change the plan…" (a sheet for your text) and "Approve in Terminal", which shows the terminal with Claude's plan dialog. If you answer at the Mac first, the card goes.

## Verification

### Unit

- [ ] Parse each Approval frame of the copied fixture (01's folder, extended by desktop 07).
- [ ] The card draws exactly the options of the item, in order, with no code per Agent.
- [ ] "Always": one tap sends nothing; a second tap within 4 s sends one `answer`; a second tap after 4 s arms it again.
- [ ] An option with text opens the sheet; Send sends `text`; an empty required text is refused in the sheet.
- [ ] `terminal`: one `answer {option: 'terminal'}`, then the view is the Terminal View.
- [ ] A lost Connection during `answer`: the write is sent again once with the same `request` on the new Host Server; an unsure end shows the Host Write's Check row (ADR 0020).
- [ ] A refused stale id gives "Answered in the terminal", not a failure.
- [ ] `approval_closed by: terminal` removes the card while an answer runs, and the answer's late end changes nothing.
- [ ] Log: the Approval's title, body and the answer text are in no Log line; the id, kind and option id are.

### Live

- [ ] Suite: `MUXIFY_E2E_MUXIFY=<desktop build> bash e2e/chat-approvals.sh` (through `e2e/sandbox.sh`). Host CLI: desktop 01, 02, 03, 05 and 06. The suite does not run Claude Code. It runs the `PermissionRequest` hook that desktop 07 installs (from the desktop worktree's `extensions/claude/`), with `TMUX_PANE` of Pane A and a payload on stdin in the shape of the spike's `payloads.jsonl`, in the background, and reads its stdout.
- [ ] Scenario and pass predicate:
  - [ ] Tool: a `Bash` payload. Pass when the card shows within 2 s; after "Allow once", the hook prints `{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}` and exits 0, and the card is gone within 2 s.
  - [ ] Deny with text: after "Deny…", text `SENTINEL-ANSWER`, Send, the hook prints `deny` with that message. The copied Log (`Copy log`) does not hold `SENTINEL-ANSWER`.
  - [ ] Always: one tap leaves the hook waiting for 5 s; two taps make it print the decision that desktop 07 names for the chosen suggestion.
  - [ ] Question: an `AskUserQuestion` payload with one question. A tap on a label makes the hook print `allow` with `updatedInput.answers` for that label.
  - [ ] Plan: an `ExitPlanMode` payload. "Change the plan…" with text prints `deny` with the text. "Approve in Terminal" makes the hook exit with no decision, and the screen shows the Terminal View.
  - [ ] Terminal first: the suite appends the tool result to the Transcript while the hook waits. Pass when the card goes within 2 s and the hook exits with no decision.
  - [ ] Not watched: with the Pane in the Terminal View on the phone (and no other watcher), a new payload makes the hook exit at once with no decision.
- [ ] One real-CLI check, by hand, as the spike ran it: a throwaway tmux server, Claude Code with the hooks of desktop 07 through `--settings`, one short prompt that asks for a harmless `touch`. Allow once from the phone. Pass when the file exists and the terminal dialog closed. This spends model tokens; run it once before merge.

### Perf

- [ ] Metric: the time from the hook's start to the card on screen, and from the tap to the hook's decision on stdout.
- [ ] Probe: the suite logs the hook's start and end times, and polls `agent-device` for the card every 100 ms. Ten runs; give the worst.
- [ ] Baseline on `master` first: the time from `tmux set -p @muxify_agent_status blocked` to the blocked mark on the Topic's card in the Title Sheet, with the same poll. It is the same link and the same Host Server.
- [ ] Fails when: hook start to card is over 1.5 s, or over the baseline plus 500 ms; or tap to decision is over 1 s on the sandbox link. The card's mount must not make a main-thread hang over 250 ms (the xctrace probe of the spec).

## Comments
