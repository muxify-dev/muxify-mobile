# Chat View

The Chat View shows an Agent Pane's conversation as rows in the Surface's place. The user switches between the Chat View and the Terminal View, types into the docked Composer and presses Send, and answers Approval cards. An Agent can bring its own Chat Adapter. The Status row counts the sub-agents that work.

Suites: `chat-view` `chat-stop` `chat-composer-focus` `chat-view-keys` `chat-approvals` `chat-adapter` `sub-agents` `jest:conversation-feed` `jest:composer`

## Sub-features

- `chat-view` shows the rows and sends text from the Composer (`chat-view`). Its step 9 proves that the native list of ADR 0072 keeps the row in view while an open tool row under it grows and folds, and step 9b while an Approval card comes in its Bottom Slot.
- `chat-stop` shows Stop in the docked Composer while the Agent works, and sends Esc into the Pane (`chat-stop`).
- `chat-composer-focus` shows the docked Composer taking the keyboard by the Pane's rule, and the intent following taps and dismisses (`chat-composer-focus`).
- `chat-view-keys` switches views with ⇧⌘C and types into the Composer from a hardware keyboard (`chat-view-keys`). Its three launches: a burst typed before any field has the keys (kept, in order, typed once; it also proves a printable key and the first key) with ⇧⌘C; a tap on the docked Composer gives it the keys, ⇧↩ and ⌥↩ make a new line, and ↩ sends; ↩ that confirms an input method. Jest proves ↩ in an empty field. Run one case with `MUXIFY_E2E_ONLY=<test name>`.
- `approvals` shows Claude Code and Codex Approvals as cards and answers the hook (`chat-approvals`).
- `adapter` shows an Agent that brings its own Chat Adapter (`chat-adapter`).
- `sub-agents` counts working sub-agents and lists them in a sheet (`sub-agents`).
- `feed` and `composer` prove the Conversation Feed and the Composer's uploads, with no simulator (`jest:conversation-feed`, `jest:composer`).

## How to get to it (user POV)

- Open an Agent Pane on the Terminal Screen.
- Press `Chat View` or `Terminal View` in the Header.
- Type in the Composer and press `Send`.
- Settings, Chat View, `Native chat list` gives every Chat View to the native list.

## Driving it with the e2e harness

Preconditions:

- The baseline in `README.md` holds, with a Host CLI that has the `conversation` capability.
- No real Agent runs. The suite writes a fake Transcript and the Pane's `@muxify_agent` options.

- **Run the Chat View suite.** Run `scripts/ios-sim run iphone -- bash e2e/run.sh chat-view`.
- **Send text.** `agent-device press 'label="Chat View"'`, fill `id="composer-input"`, then press `label="Send"`.
- **Prove the Pane got it.** Read the Pane through the sandbox's tmux in a `wait_until`.

## Gotchas

- `chat-approvals codex` needs a desktop build: `MUXIFY_E2E_MUXIFY=<desktop build>`. See `e2e/lib/codex-approvals.sh`.
- `jest:conversation-feed` needs `MUXIFY_HOST_CLI` set to a Host CLI with the `conversation` capability.
- `chat-view-keys` types ↩ as `typeKey("\n")`: `"\r"` reaches no input on the iPhone simulator. The suite taps the docked Composer, so a LogBox warning toast over it fails the suite: fix the warning, or ignore a false one in `src/app/_layout.tsx`.
- `chat-view`, `chat-approvals` and `sub-agents` turn the native chat list on (`e2e/lib/chat-engine.sh`). `MUXIFY_E2E_CHAT_ENGINE=react-native` runs them with the list off. On the React Native list, steps 9 and 9b of `chat-view` are a control: it passes when it sees the jump that the native list fixes, and fails when the row to read stays. `MUXIFY_E2E_PROBE=1` runs steps 9 and 9b only. The native list's id is `chat-list-native`.
- A change in `modules/chat-list/` needs a new build: `scripts/ios-sim run iphone -- bash scripts/build-app.sh`.
- `e2e/lib/` holds the Transcript and Approval fixtures. A change there touches every suite here.
