# Home and Go to

Home shows a section for each Host: its header, and its Board of Topic cards or its Sessions, with Go to at the bottom. The user moves Board Sessions, runs Session and Window Actions, chooses the shown lists, and sees Topics that the Host makes while Home is open.

Suites: `go-to` `board-sessions` `session-window-actions` `chooser-settings` `notice-still` `last-opened` `jest:host-server` `jest:host-server-contract`

## Sub-features

- `go-to` opens Go to at the bottom of Home, with a group for each open Host, and the view control (`go-to`).
- `board-sessions` moves one Board Session card by a drawn target, taps a live and a Dormant card, and runs Move to Topic from a Session card in the Title Sheet (`board-sessions`). The other Board writes are in the Host Server contract (`jest:host-server-contract`).
- `session-window-actions` renames, kills and makes Sessions and Windows, and Mark All as Read (`session-window-actions`).
- `shown-lists` chooses the lists that the Title Sheet shows (`chooser-settings`).
- `notice-still` proves that a Banner never moves the content: a row on the Logs page under a Note, and the view control and the rows of Home under a Host Problem (`notice-still`).
- `last-opened` turns on Mark Last Opened and sees the tint on the card of the Topic it opened, also after a Disconnect and a relaunch (`last-opened`). Which row has the mark is Jest (`src/domain/last-opened.test.ts`).
- `live` shows a Topic that `muxify topic new` made while Home is open: a real `muxify server` pushes it (`jest:host-server`), and Home shows the push (Jest, `src/topics/live-home-journey.test.tsx`).
- `go-home` goes Home from a Terminal Screen, at the Host's section: Disconnect, Go Home and the Grip action Home (Jest, `src/navigation/go-home-journey.test.tsx`; `home_from_terminal` in `e2e/host-screen.sh`).

## How to get to it (user POV)

- Home is the first screen. Each Host's section has its Board or Sessions.
- Press `Go to` at the bottom, or `Board` or `Sessions` in the view control.
- Long-press a Session card for its menu.
- Press `Options for Dev Host` for the Host Options.

## Driving it with the e2e harness

Preconditions:

- The baseline in `README.md` holds.
- The sandbox starts with Session 0 and the Sessions view on Home. A suite about Topic cards takes `homeTab` out of the settings to get the Board view (`e2e/topics-tab.sh`).

- **Run the real Host Server suite.** Run `bash e2e/run.sh jest:host-server`, with no simulator.
- **Open the Host.** Home shows it: `wait 'label="Options for Dev Host"'`. `back_to_home` in `e2e/host-screen.sh` presses Back until Home is on top, and `home_from_terminal` goes Home with the Grip.
- **Prove a write.** After each step, a suite asks the sandbox's `muxify` or `tmux` until the Host has the change, then asserts the row.

## Gotchas

- `board-sessions` takes a part of the 345 s it took before the Board writes moved into the Host Server contract (measured, 4 runs). Run it only for Board Session changes.
- A menu item is first a cell and later a button. Wait for `role=button label="X"` before you press it.
- `close` and `New` each match two elements. Press them by role.
