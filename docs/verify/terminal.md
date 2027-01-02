# Terminal Screen

The Terminal Screen shows one Pane in the Surface over an Attach to tmux. The Header shows the Session and the program. Its Title Sheet lists Windows, Topics and Sessions, and Options. The user types into the Pane, selects and copies text, splits a Window, and opens a Pane from a link.

Suites: `slow-topic` `window-pick` `ls-round-trip` `header` `selection` `open-links` `split-focus` `key-bindings` `split-deadline` `slow-link` `regressions` `direct-terminal` `jest:control-mode`

## Sub-features

- `slow-topic` checks the M, the stage words and the cards on Home when one Host answers slowly.
- `window-pick` checks the amber waiting line, Cancel, a newer pick, and the red closed Window line. It compares the position of the text and the Key Row before and after each failure.
- `round-trip` opens Session 0, types `ls` and Enter, reads the bytes back on the Surface, and opens the Session again after Back (`ls-round-trip`).
- `header` shows the items of Options on a Session in no Topic and on a Topic's Session, and runs New Window (`header`).
- The Panes sheet and its Zoom switch are proved in Jest (`src/components/picker-sheet.test.tsx`) and on tmux by `pane-swipes` (the Layout map opens the sheet, Zoom Pane turns the Zoom off).
- `selection` selects text with a long press, copies it, and pastes into the Pane (`selection`).
- `open-links` opens a tapped http or https link in the Web View as a Phone Tab, and sends the Pane no click (`open-links`).
- `split-focus` gives the keyboard to the new Pane after a split (`split-focus`).
- `key-bindings` turns on the toggle of tmux key bindings in Settings, makes a Window with the prefix and c, shows copy mode, a list and a prompt over the Pane, and gives the next key to the program (`key-bindings`).
- `split-deadline` checks the place, words, colour and loading animation of the Placeholder before and after the 30 s limit and when tmux refuses.
- `slow-link` holds each chunk of the link, and proves that a Split or New Window shows its Placeholder Pane or Window in the frame of the tap and in the place of the new Pane, with Zoom on and off, shows the keys typed meanwhile dimmed, and drops both when tmux answers (`slow-link`).
- `direct-terminal` opens a Pane from a link, past the iOS alert, then opens a Session from a link in a page and goes Back to that page (`direct-terminal`).
- A link that names the machine and the Session (`muxify://select?host=desktop&session=work%2Fapi`, or `topic=<id>` in place of the Session) is proved in Jest (`src/navigation/select-link-journey.test.tsx`). So is Back from it: to the screen that the user was on, with its name beside the chevron (`src/navigation/link-stack.test.ts`, `src/navigation/return-to-journey.test.tsx`).
- `regressions` keeps every fixed bug fixed (`regressions`).
- `attach` drives the Attach against a real tmux, with no simulator (`jest:control-mode`).

## How to get to it (user POV)

- On Home, press `Session 0`.
- Press the title in the Header (`id="header-title"`).
- Long-press text in the Pane.

## Driving it with the e2e harness

Preconditions:

- The baseline in `README.md` holds.
- The sandbox's Session 0 runs a bash whose prompt is `$ `. Suites address its Pane as `0:0.0`.

- **Run the link suite.** Run `scripts/ios-sim run iphone -- bash e2e/run.sh direct-terminal`. It takes about 25 s (measured, 2 runs).
- **Open the Pane.** `agent-device press 'label="Session 0"'`, then `wait 'id="pane-command"'`.
- **Prove what tmux got.** Read the Pane with the sandbox's `tmux capture-pane -p -t 0:0.0` in a `wait_until`.
- **Prove the Attach alone.** Run `bash e2e/run.sh jest:control-mode`. It needs no simulator.

## Gotchas

- `src/app/terminal.tsx` and `src/tmux/` touch most suites. Pick the suite whose subject you changed, and let the full run on `master` catch the rest.
- `regressions` failed 8 of 10 runs in the history (measured). Read which numbered check failed in its log.
