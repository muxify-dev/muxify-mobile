# Keyboard and Key Row

The Key Row sits over the software keyboard: key pairs, sticky modifiers, arrows and ⌘. Keyboard Shortcuts such as Copy Pane text and Clear Pane run from it and from a hardware keyboard. Every key press must reach tmux as the program in the Pane expects, on every tmux version.

Suites: `key-row` `command-keys` `physical-keyboard` `keyboard-latch` `jest:tmux-keys`
Guards: `src/components/key-row.tsx` `src/keyboard/*` `src/app/keyboard-shortcuts.tsx` `src/hooks/use-keyboard.ts` `src/hooks/use-cover-action.ts` `src/domain/keyboard.ts` `src/domain/typing.ts` `src/domain/cover.ts` `src/lib/modifier-keys.ts` `src/lib/terminal-input.ts` `src/lib/input-notice-copy.ts` `src/tmux/key-press.ts` `src/tmux/input-*.ts` `src/tmux/verb-guard.ts` `modules/key-commands/*` `modules/keyboard-snapshot/*`

## Sub-features

- `key-row` presses pairs, sticky modifiers, arrows, Copy Pane text, Clear Pane and Paste (`key-row`).
- `command-keys` runs a ⌘ chord the same from the Key Row and from a hardware keyboard (`command-keys`).
- `physical-keyboard` keeps the Key Row with a connected keyboard (`physical-keyboard`).
- `keyboard-latch` makes the Key Row follow one keyboard snapshot, on the iPad (`keyboard-latch`).
- `tmux-keys` sends every hardware key through the app's path into tmux 3.0a to the latest, with no simulator (`jest:tmux-keys`).

## How to get to it (user POV)

- On the Terminal Screen, press `Keyboard`.
- Press `control`, `option`, or a pair such as `tilde quote`.
- Press ⌘ and a letter on a hardware keyboard.

## Driving it with the e2e harness

Preconditions:

- The baseline in `README.md` holds.
- The sandbox turns keyboard minimization off, so iOS shows the full software keyboard.

- **Run the Key Row suite.** Run `ios-sim run iphone -- bash e2e/run.sh key-row`. It takes about 130 s (measured).
- **Press a key.** `agent-device press 'label="Keyboard"'`, then `press 'label="control"'`.
- **Prove what tmux got.** Read the Pane through the sandbox's tmux in a `wait_until`.
- **Prove every tmux version.** Run `env -u TMUX -u TMUX_PANE pnpm e2e:tmux-keys`. Older versions need Docker.

## Gotchas

- `keyboard-latch` needs an iPad: run `ios-sim run ipad -- bash e2e/run.sh keyboard-latch`. On the iPhone it fails (inferred from its header and its 1 FAIL in the history).
- `command-keys` uses its own runner bundle id. Two runners on one id make iOS stop one.
- `key-row` failed 12 of 15 runs in the history (measured). Read which check failed before you change code.
