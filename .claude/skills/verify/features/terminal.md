# Terminal Screen

The Terminal Screen shows one Pane in the Surface over an Attach to tmux. The Header shows the Session and the program. Its Title Sheet lists Windows, Topics and Sessions, and Options. The user types into the Pane, selects and copies text, splits a Window, and opens a Pane from a link.

Suites: `ls-round-trip` `header` `pickers` `selection` `open-links` `split-focus` `regressions` `direct-terminal` `ad-bundle` `jest:control-mode`
Guards: `src/app/terminal.tsx` `src/tmux/*` `src/components/terminal-header.tsx` `src/components/title-sheet.tsx` `src/components/picker-sheet.tsx` `src/components/options-sheet.tsx` `src/components/sheet-*` `src/components/header-band.tsx` `src/components/trackpad-scroll.tsx` `src/hooks/use-pane-view.ts` `src/hooks/use-title-sheet.ts` `src/hooks/use-tmux-writes.ts` `src/hooks/use-route-session.ts` `src/domain/title-*.ts` `src/lib/options-table.ts` `src/lib/terminal-*.ts` `src/lib/mouse-wheel.ts` `src/lib/trackpad-gesture.ts` `src/navigation/use-push-ended.ts` `modules/trackpad-scroll/*` `patches/*`

## Sub-features

- `round-trip` types `ls` and Enter, and reads the bytes back on the Surface (`ls-round-trip`).
- `header` shows the title, the Title Sheet and the Options (`header`).
- `pickers` picks a Window and a Pane from the Title Sheet (`pickers`).
- `selection` selects text with a long press, copies it, and pastes into the Pane (`selection`).
- `open-links` opens a tapped http or https link in the Web View as a Phone Tab, and sends the Pane no click (`open-links`).
- `split-focus` gives the keyboard to the new Pane after a split (`split-focus`).
- `direct-terminal` opens a Pane from a link, past the iOS alert (`direct-terminal`).
- `regressions` keeps every fixed bug fixed (`regressions`).
- `ad-bundle` replays tmux attach, the Surface, the Session picker and back to Home (`ad-bundle`).
- `attach` drives the Attach against a real tmux, with no simulator (`jest:control-mode`).

## How to get to it (user POV)

- On the Host Screen, press `Session 0`.
- Press the title in the Header (`id="header-title"`).
- Long-press text in the Pane.

## Driving it with the e2e harness

Preconditions:

- The baseline in `README.md` holds.
- The sandbox's Session 0 runs a bash whose prompt is `$ `. Suites address its Pane as `0:0.0`.

- **Run the link suite.** Run `ios-sim run iphone -- bash e2e/run.sh direct-terminal`. It takes about 25 s (measured, 2 runs).
- **Open the Pane.** `agent-device press 'label="Session 0"'`, then `wait 'id="pane-command"'`.
- **Prove what tmux got.** Read the Pane with the sandbox's `tmux capture-pane -p -t 0:0.0` in a `wait_until`.
- **Prove the Attach alone.** Run `env -u TMUX -u TMUX_PANE pnpm e2e:control`. It needs no simulator.

## Gotchas

- `src/app/terminal.tsx` and `src/tmux/` touch most suites. Pick the suite whose subject you changed, and let the run of every suite catch the rest.
- The debug build's warning toast covers the bar at the bottom. Run `agent-device react-native dismiss-overlay` before you press there.
- `regressions` failed 8 of 10 runs in the history (measured). Read which numbered check failed in its log.
