# Chat View — phone part, first version

Status: ready

Goal: the phone shows a Pane where an Agent runs as a Chat View. The user reads the Agent's Entries as a native chat and answers its Approvals. This is the first version for Claude Code and Codex, with sub-agents and Approvals.

Decisions: mobile ADR 0045 (and 0010, 0022, 0031, 0040, 0041, 0042); desktop ADRs 0106, 0107 and 0108; the proposal page (`muxify-read-mode-proposal.html`, sections 4, 7, 7b and 8, decisions D1 to D11); the spike result (`d5-spike-result.md`). Terms: `.grill-context/GLOSSARY.0001.61425a46.md` and `CONTEXT.md`.

## What changes

- The Host Server client declares the `conversation` capability and follows one Conversation Feed per shown Agent Pane. It keeps the Entries in memory only, asks with `after` on each new subscription, and starts again on a new conversation id.
- On the Terminal Screen, a Pane where an Agent runs opens in the Chat View. The Chat View takes the place of the Surfaces in `surfaceArea`. The tmux attach and the Surfaces stay mounted under it, so the switch back is at once.
- A Header icon left of Options switches the view (`>_` in the Chat View, a speech bubble in the Terminal View). A Grip action, a toggle in Options and a Keyboard Shortcut do the same.
- The Chat View draws user bubbles, assistant markdown, one collapsed row per tool call and result, markers, sub-agent thread rows and a Status row. It follows the bottom, and shows "↓ N new" when the user scrolled up.
- The Composer is docked at the bottom of the Chat View (mobile ADR 0046). The user types to the Agent there, in a native text field with the keyboard's autocomplete. It is the same Composer as in the Terminal View: one Draft per Pane, the same Attachments, held keys and Send through the Outbox. The sent text shows at once as a dimmed Pending Message, and as a user bubble when the Agent writes it to its Transcript (mobile ADR 0048). Send is off while an Approval is open, with "Answer the Approval first".
- Claude Code Approvals show as cards that the user answers. Codex tool Approvals too. A Codex question is read-only. While another app's Chat View holds a Codex Approval, the phone's Terminal View of that Pane shows "Approval open in the Chat View · Answer here".

## PRs in landing order

| Id | Title | Blocked by | Review by Gleb before merge |
|---|---|---|---|
| 01 | Conversation Feed client and Entry store | desktop 03 Conversation Feed capability (fixture folder only) | no |
| 02 | Read-only Chat View in the Surface's place | 01; desktop 01 Entry fields in decoders, desktop 02 Extensions record the Transcript path, desktop 03 (for the live box) | yes |
| 03 | Threads, older Entries and the whole Entry | 02 | yes |
| 04 | Claude Code Approval cards and `answer` | 02; desktop 06 Approval rendezvous design, desktop 07 Claude Code tool Approvals, desktop 08 question and plan Approvals | yes |
| 05 | Codex Approvals and the Terminal View bar | 04; desktop 09 Codex Approvals | yes |

The slice order is the one Gleb asked for. I changed nothing in it.

## Dependency graph

```
desktop 03 ──► 01 ──► 02 ──► 03
desktop 01, 02 ─────► 02 (live box)
                       └───► 04 ──► 05
desktop 06, 07, 08 ────────► 04
desktop 09 ────────────────────────► 05
```

- **01** branches from `master`. It does not wait on any mobile PR. Work on it can start at once against hand-made frames that follow the contract. It merges only when desktop 03 has pinned the wire form in MuxifyCore's `Tests/MuxifyCoreTests/Fixtures/Protocol/<NN>-conversation/frames.jsonl` and 01 has copied that folder.
- **02** waits on 01. Its live box needs a Host CLI built from a desktop commit that has desktop 01, 02 and 03.
- **03** and **04** both wait on 02 only (among mobile PRs). They are independent of each other and can run in parallel, each on its own branch from 02's merge.
- **05** waits on 04, because it reuses the Approval card, the `answer` Host Write and the Approval store.

## Files each PR may touch

| PR | Files |
|---|---|
| 01 | `src/ssh/host-server.ts`, new `src/ssh/conversation-feed.ts`, new `src/chat/conversation.ts`, new `src/chat/conversation-store.ts`, `src/ssh/host-connections.ts` (lifecycle only), `src/test-support/fake-host-server.ts`, `src/test-support/protocol-frames.ts`, new `src/ssh/__fixtures__/host-server/<NN>-conversation/frames.jsonl`, new `e2e/conversation-feed.test.ts`, `package.json` (one script), tests next to each file |
| 02 | `src/app/terminal.tsx`, `src/components/terminal-header.tsx`, new `src/components/chat-view.tsx`, new `src/components/chat-rows.tsx`, new `src/components/chat-markdown.tsx`, new `src/chat/chat-view-choice.ts`, new `src/hooks/use-conversation.ts`, `src/lib/grip-actions.ts`, `src/keyboard/keyboard-shortcuts.ts`, `src/tmux/attach.ts` (shown Panes only), `package.json` and `pnpm-lock.yaml` (the markdown library), new `e2e/chat-view.sh`, `e2e/lib/transcript.sh` (new helper), `CONTEXT.md`, `docs/adr/0045-*.md` (Consequences), the docked Composer: `src/composer/composer-panel.tsx`, `src/domain/keyboard.ts`, new `src/chat/send-off.ts`, new `docs/adr/0046-*.md`, tests |
| 03 | `src/components/chat-view.tsx`, `src/components/chat-rows.tsx`, new `src/app/chat-thread.tsx`, `src/app/_layout.tsx` (one `Stack.Screen`), new `src/components/whole-entry-sheet.tsx`, `src/chat/conversation-store.ts`, new `src/chat/older-entries.ts`, `src/ssh/conversation-feed.ts` (thread subscribe), `e2e/chat-view.sh` (new steps), `CONTEXT.md`, tests |
| 04 | `src/chat/conversation.ts` (Approval parse), `src/chat/conversation-store.ts`, new `src/chat/answer.ts`, new `src/components/approval-card.tsx`, new `src/components/answer-text-sheet.tsx`, `src/components/chat-view.tsx`, `src/app/terminal.tsx` (switch to Terminal View after "… in Terminal"), new `e2e/chat-approvals.sh`, `CONTEXT.md`, new `docs/adr/0047-*.md` (second tap and the text sheet), tests |
| 05 | `src/components/approval-card.tsx`, new `src/components/approval-bar.tsx`, `src/app/terminal.tsx` (the bar over the Surface), `src/hooks/use-conversation.ts` (watching or not), `src/ssh/conversation-feed.ts`, `e2e/chat-approvals.sh` (Codex steps), `CONTEXT.md`, tests |

Two PRs that run at the same time (03 and 04) both touch `chat-view.tsx`, `chat-rows.tsx`, `conversation-store.ts` and `CONTEXT.md`. The second one to merge rebases. Neither changes the other's part of those files.

## Rules that every PR keeps

- **Expo v57.** Read the versioned docs at https://docs.expo.dev/versions/v57.0.0/ before you write code (AGENTS.md). For the Header icon, read the `Stack.Toolbar` page of Expo Router v57.
- **tmux.** Every e2e suite and probe runs through `bash e2e/sandbox.sh`, or makes its own run folder as `e2e/host-server.test.ts` does. Never touch the user's default tmux server or `/Applications/Muxify.app` (AGENTS.md).
- **Host CLI for live boxes.** The sandbox's default Host CLI path (`../muxify-shell/build/host-cli/…`) does not exist in the worktree layout. Build the desktop branch with `make host-cli` in the desktop worktree, then run each suite with `MUXIFY_E2E_MUXIFY=<desktop worktree>/build/host-cli/muxify-darwin-$(uname -m)` (and `MUXIFY_HOST_CLI` for the jest suites). Each live box names the desktop issues that build must have. A Host CLI without `conversation` gives the Terminal View only, and that is a check too.
- **Seeding a Transcript.** A suite does not run a real Agent. It links `/bin/sleep` as `$MUXIFY_E2E_ROOT/claude` (or `codex`), as `e2e/unread-on-visit.sh` does, so the Host finds an Agent by the Pane's command. It copies a real Transcript from the desktop repo's MuxifyCore fixtures (`Tests/MuxifyCoreTests/Fixtures/claude-2.1.296.jsonl`, `codex-0.162.1.jsonl`) into the run folder, and sets `@muxify_agent`, `@muxify_agent_conversation` and `@muxify_agent_transcript` on the Pane with `tmux set -p` (the option of desktop 02; Codex writes its path in its report file, so a Codex suite writes that file as desktop 02 names it). It appends lines to make new Entries. `e2e/lib/transcript.sh` (made in 02) holds these steps.
- **Log.** Each module speaks under `chat` (ADR 0010). The Log records decisions: subscribe, head reset with the counts, `after` values, Approval ids, kinds and option ids, and failures. It never records Entry text, tool input or output, an Approval's title or body, or the text the user types in an answer. A unit test in each PR checks this with a sentinel string in the fixture text.
- **Memory only.** Entries live in memory for the process. They never go to disk, to the Log or to a cache file.
- **Perf boxes.** The probe is Instruments on the iPhone 17 simulator, Release build, as ADR 0041 measured: `xcrun xctrace record --template 'Time Profiler' --instrument Hangs --device "$SIMULATOR_UDID" --attach dev.muxify.app --time-limit 20s --output <run>.trace` while the suite drives the scenario, run through `scripts/ios-sim run iphone -- …`. Then `xcrun xctrace export --input <run>.trace --xpath '//table[@schema="hang-risks" or @schema="potential-hangs"]'`. Measure the baseline on `master` first, with the same scenario minus the new part. Run each number three times and give the worst. Follow the benchmark checklist before you report a number.

## Interaction choices this plan makes

ADR 0045 does not settle these. The plan picks one answer for each. Gleb reviews them with the PR that brings them, and can change any of them.

1. **One Pane at a time.** The Chat View shows the active Pane only and fills `surfaceArea`, as Zoom does. In a Window that is not zoomed, the other Panes are not on screen while the Chat View shows. So Unread on visit reads only the active Pane while the Chat View shows (02).
2. **The Composer is docked in the Chat View.** Changed in Gleb's review of 02 (ADR 0046). No Surface holds the keyboard and the Key Row hides. The keyboard comes up from a tap on the docked Composer, and a hardware key without ⌘ types into it. Keyboard Shortcuts still work. Send is off while an Approval is open; until 04 brings the Approvals, a `head` Status `blocked` counts as one (02).
3. **Pane Swipe on the Chat View.** A horizontal drag on the Chat View is the Pane Swipe, with the same thresholds. A vertical drag scrolls the chat (02).
4. **Keyboard Shortcut ⇧⌘C**, "Switch Chat View and Terminal View". No other Keyboard Shortcut uses it (02).
5. **Status row.** The last row says the Status with its mark and the time since the Status changed, for example "working · 2 min". With no Status yet it says "No turn yet" (02).
6. **A thread is a pushed screen.** A sub-agent row pushes a Chat View of the thread over the Terminal Screen. The left edge goes back (ADR 0034). The thread screen has the same Header title and no Header icon (03).
7. **"Always" takes a second tap.** The first tap changes the button to "Tap again: Always" for 4 s. A second tap in that time sends it (04).
8. **Text answers in a sheet.** "Change the plan…" and "Deny…" open a sheet with one text field and Send. It is not the Composer, because the Composer writes into the Pane through the Outbox (ADR 0022), and this text goes to the hook (04).
9. **"… in Terminal" switches the view.** After "Approve in Terminal" or "Answer in Terminal", the Pane shows its Terminal View, where the dialog is (04, 05).

## Later (no issues now)

- Fewer Markers: Gleb does not need most Markers (compaction, interrupt, API error) soon after he sees them. Think about how to drop them, after the core is built (his note on desktop 05, 2026-11-29).
- Image bytes (the Chat View shows only an "Image" placeholder chip in the first version).
- On iPad, the Chat View beside the Terminal View.
- Membr and Lavish Chat Adapters, and Pi and OpenCode.
- A Setting per Agent kind for the first view (ADR 0045, rejected for now).
- VoiceOver on a long chat: the accessibility tree of a long Chat View is large (the test tool reads it about ten times slower than the Terminal View's). Gleb chose to check it later (mobile 03 review, 2026-11-29).

## Conversation Feed contract (shared by both specs — change it only together)

Version 2: it settles the gaps that both planning passes found. Source of truth for both repos. Decisions: desktop ADRs 0106–0108, mobile ADR 0045. The phone reaches the Host Server only through `muxify server` over SSH (newline JSON, keyed items that push state, nothing replayed — desktop ADR 0085; capabilities, never builds — desktop ADR 0086). Desktop 03 pins the exact JSON form of each keyed item in its fixture folder under `Tests/MuxifyCoreTests/Fixtures/Protocol/`; the phone's tests copy those frames.

### Capabilities

- `conversation` (desktop 03): `subscribe`, `head`, `entry`, `marker`, `conversation_entries`. Without it, a client shows the Terminal View only.
- `approvals` (desktop 07): the `watch` key, `head.approvals`, `approval`, `approval_closed`, `answer`. A new event kind needs its own capability (ADR 0086, change rule 2), and `conversation` ships before Approvals.

### Entry (MuxifyCore, extended; index never changes)

```
Entry  { index, at?, role: user|assistant|tool_call|tool_result, tool?, text,
         call?        // vendor call id: links tool_result to tool_call
         thread?      // on a sub-agent call: {id, kind, title}
         clipped?     // full length in UTF-8 bytes when text was clipped; cut on a character boundary
         meta?        // compact_summary | interrupt: a user Entry that the app draws as a Marker
         turn }       // which user turn the Entry belongs to
Marker { before, kind: compacted|resumed|aborted|api_error }   // between Entries, no index; wire values are snake_case (desktop ADR 0085)
```

Thinking stays out. Image placeholders are not in the first version.

### Subscription

- Client → `subscribe {conversation: {pane: "%65", after: <index>|null, have: <conversation id>|null, watch: true|false}}`, or `subscribe {conversation: {thread: {id, kind, parent}, after, have, watch}}` for a sub-agent's conversation (`parent`: the parent conversation id; one key, so one capability check). `after` counts only when `have` is the current id. A `head` with a smaller `count` than the client holds means the Transcript got shorter: drop every Entry at `count` and above.
  - `after: null` = open: the server sends the last N Entries (N = 200).
  - `after` more than N behind the end: the server sends the last N only; the client loads the gap by scrolling up.
  - `have` differs from the current conversation id (`/clear`, resume): the server sends the new `head`, and `after` is ignored.
  - `watch: true` only while a Chat View shows the Pane. A Terminal View subscribes with `watch: false` to learn the `head` and the open Approvals. The phone ends every subscription when it goes to the background. Only `watch: true` holds a waiting hook.
- Server → keyed items:
  - `head {agent: <kind>|null, id: <conversation id>|null, count, status: working|blocked|done|failed|null, approvals: [<approval id>]}`. `agent: null`: no Agent in the Pane now (none, or it ended). `id: null`: the Agent has no conversation yet. A new `id` means: drop everything, start again. `approvals` lists the open Approvals; the client drops any Approval it holds that is not in the list.
  - `entry <index>`: one Entry; text clipped above 4 KiB.
  - `marker <before>.<kind>`: one Marker.
  - `approval <id>`: `{id, kind: tool|question|plan, title, body, call|null, thread|null, terminal: live|blocked, options: [Option], questions: [Question]}`. On subscribe, the server sends one for each open Approval.
    - `Option {id, label, style: primary|normal|destructive, takes_text, confirm, to_terminal, effects?, description?}`: `takes_text` opens a text field, `confirm` needs a second tap, `to_terminal` hands the Approval to the terminal. `effects` is a list of plain-language lines that say what the option changes after this Approval, one line for each change. A line can hold markdown code spans (a rule, a folder). The field is absent when the option has no effects, and a client that does not know it shows the option as before. Only Claude Code's "Always allow…" has effects now (desktop 08, Gleb's decision A, 2026-11-29). `description` is what the option means, in the Agent's words, and a client shows it under the label. Claude Code's question options carry the `description` of `AskUserQuestion`. The field is absent when it is empty, and a client that does not know it shows the option as before (desktop 08c, Gleb's decision, 2026-11-29).
    - `Question {id, text, options: [Option], multi, other}`: for `kind: question` only. `other: true`: the question takes a typed answer. The client shows "Other…", which opens a text field for that question, and sends the text in `answer.other`. A client offers "Other…" only when `other` is true.
  - `approval_closed <id>`: `{id, by: chat|terminal|timeout|interrupt}`.
- One tail per Transcript on the Host serves every client.

### Requests

- `conversation_entries {conversation, from, to}`: Entries `from`…`to` inclusive, at most 200, in index order, clipped as in the push. A Host Read (mobile ADR 0040).
- `conversation_entries {conversation, index, whole: true}`: one Entry with its text up to 8 MiB, which keeps a frame under the 16 MiB limit of desktop ADR 0085; `clipped` stays set when the Entry is longer.
- `answer {request, approval, option|null, answers: {<question id>: [<option id>]}|null, other?: {<question id>: <text>}, text|null}`: first answer wins. `other` holds the typed answer of each question that has one, and is absent when there is none. Each question of a `question` Approval needs one answer: picks, a typed text, or, for a `multi` question only, picks and a typed text. The server removes the spaces around a typed text. It refuses a blank typed text, a typed text for a question that is not `other`, picks and a typed text for a question that is not `multi`, and a typed text with an `option`. A refusal is `{error: stale|unknown|answered}`. `request` follows desktop ADR 0093: a resend applies once. The ledger is the Request ledger of desktop ADR 0083 (see below).

### Approval values per Agent (from the spike)

| | Claude Code | Codex |
|---|---|---|
| tool | options allow-once / always… (`confirm`) / deny… (`takes_text`); `terminal: live`. "Always allow…" shows only when the hook has `permission_suggestions`, and answers with them as `updatedPermissions`. Its `effects` has one line for each suggestion: the rule, mode or folders it adds or removes, and where it is kept (this session, this project for you or for everyone, all your projects). A kind that the server does not know shows as its raw name, never hidden | allow / deny; `terminal: blocked` while a watcher holds it |
| question | `AskUserQuestion`: `questions` from its 1–4 questions, `multi` from `multiSelect`; answered with `allow` and `updatedInput`: the tool input as it came, plus `answers` that maps each question's text to its label, and for a `multi` question to its labels joined with ", " in the order of its options (`{"Which colours?": "Red, Blue"}`). Confirmed by desktop 08 with Claude Code 2.1.332 (2026-11-29). A `Question.id` is its place in the list ("0"…"3"), and an `Option.id` its place in the question, so `answer.answers` names no label. `other: true`: a typed answer goes in `answers` as Claude Code's own "Type something" writes it. For a question that takes one answer, its label or the typed text, as it is (`{"Which colour?": "Purple, dark"}`). For a `multi` question, its labels in the order of its options, then the typed text, joined with ", ". Each part that holds ", " or a quote mark is in JSON quotes, a label as well as a typed text (`{"Which fruits?": "Apple, Plum, \"Kiwi, gold\""}`; `Kiwi,gold` stays as it is). Confirmed by desktop 08c with Claude Code 2.1.332 (2026-11-29): the terminal wrote these forms, for typed texts and for the picked labels `Kiwi, gold` and `Fig "big"`, and the same forms from the hook gave the same tool result. Claude Code's own dialog lists the picked labels in the order of the taps; the order of the options gives the same labels. Labels that hold ", " are allowed (Gleb's decision B, 2026-11-29), and the quotes keep each one a single part of the answer. Two questions with equal texts (Unicode canonical equality) would share one key in `answers`, so such a set is terminal-only: `questions: []`, the texts in `body`. The server refuses picks that come with a `text` | read-only: one option "Answer in Terminal" (`to_terminal`) |
| plan | "Change the plan…" (deny, `takes_text`) and "Approve in Terminal" (`to_terminal`, no decision). "Change the plan…" needs a text: a client keeps Send off while the text is empty or only whitespace, and the server refuses an empty text (the contract has no field for this, so the rule is per kind) | — |
| closed by terminal | the Adapter sees the tool result → `approval_closed by: terminal` | cannot happen while held |
| sub-agent | the Approval comes on the Pane's feed with `thread` set; desktop 07 confirms it in a live run | not studied |

An option with `to_terminal` makes the hook return no decision, and the app switches the Pane to the Terminal View.

### How an Approval reaches the watchers (desktop ADR 0109, accepted 2026-11-29)

The waiting hook owns the Approval. It runs `muxify agent approval`, which listens on its own socket under `$HOME/.local/state/muxify/approvals/`. Each watcher (the Mac app for its Local Environment, each Host Server) finds the socket through a folder event and connects. The socket protocol is local to one machine and is not part of this contract. What the contract gets from it:

- **"Watched" is the subscription's `watch`.** A watcher holds a presence file, with a `flock`, for each conversation it has a `watch: true` subscription for, and connects to that conversation's Approvals with `watch`. Only `watch` holds the hook.
- **A Terminal View learns of a held Approval from its `watch: false` subscription.** The watcher connects with `list`, and puts the Approval in `head.approvals` and in an `approval` item, so the Terminal View can show "Approval open in the Chat View · Answer here".
- **Nobody watches.** When no watcher connects within 1 s, the hook gives the Approval back to the terminal. When the last `watch` connection ends or changes to `list`, or a client picks an option with `to_terminal` ("Answer here", "… in Terminal"), the hook returns no decision and each watcher sends `approval_closed {by: terminal}`. No new `by` value.
- **The `answer` Request ledger is the Request ledger of desktop ADR 0083.** The hook writes the row of the first answer; each Host Server reads it, so a resend after a reconnect gets the first result.
- **Refusals:** `answered` (another answer won), `stale` (the Approval closed another way), `unknown` (no such Approval).
- **Limits:** a `$HOME` longer than 55 bytes, or a home that cannot hold a socket or a lock, gives no Approvals in the Chat View (the terminal works as today). A silent drop of a phone's Connection holds a Codex Approval up to the Host Server's 45 s silence timeout. On a Mac without the Command Line Tool, the hook runs the `muxify` binary inside `Muxify.app`.

## Contract problems found while planning (settled in contract version 2)

Both planning passes found gaps in version 1. Version 2 above settles them. Issues that cite a problem here read the contract part named below.

| Problem | Settled in |
|---|---|
| 1 wire form of a keyed item | desktop 03 pins it in its fixture folder |
| 2 first state complete, closed Approvals | `head.approvals`; open Approvals sent on subscribe |
| 3 a subscription counts as "watched" | `subscribe … watch`; subscriptions end in the background |
| 4 no Agent, no id yet, Agent ended | `head.agent: null`, `head.id: null` |
| 5 resubscribe after a conversation change | `subscribe … have` |
| 6 options carry no behaviour | `Option {style, takes_text, confirm, to_terminal}` |
| 7 several questions, `multiSelect` | `Question`, `answer.answers`; desktop 08 confirmed the `multi` form (labels joined with ", ") |
| 8 `conversation_entries` shape | `{conversation, from, to}` at most 200; `{…, index, whole: true}` up to 8 MiB |
| 9 `answer` request and refusal | `answer.request`; `{error: stale|unknown|answered}` |
| 10 Status values | `head.status` lists them |
| 11 sub-agent Approvals | on the Pane's feed with `thread` set; desktop 07 confirms |
| 12 image placeholders | out of the first version |
