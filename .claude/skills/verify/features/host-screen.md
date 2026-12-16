# Host Screen and Go to

The Host Screen shows one Host: the Board of Topic cards, the Sessions tab, and Go to at the bottom. The user moves Board Sessions, runs Session and Window Actions, chooses the shown lists, and sees Topics that the Host makes while the screen is open.

Suites: `go-to` `board-sessions` `session-window-actions` `chooser-settings` `notice-still` `jest:host-server` `jest:host-server-contract`

## Sub-features

- `go-to` opens Go to and the tab control at the bottom of the Host Screen (`go-to`).
- `board-sessions` moves one Board Session card by a drawn target, taps a live and a Dormant card, and runs Move to Topic from a Session card in the Title Sheet (`board-sessions`). The other Board writes are in the Host Server contract (`jest:host-server-contract`).
- `session-window-actions` renames, kills and makes Sessions and Windows, and Mark All as Read (`session-window-actions`).
- `shown-lists` chooses the lists that the Host Screen shows (`chooser-settings`).
- `notice-still` proves that a Banner never moves the content: a row on the Logs page under a Note, and the view control and the rows of Home under a Host Problem (`notice-still`).
- `live` shows a Topic that `muxify topic new` made while the screen is open: a real `muxify server` pushes it (`jest:host-server`), and the open Host Screen shows the push (Jest, `src/topics/live-host-screen-journey.test.tsx`).

## How to get to it (user POV)

- On Home, the Host's section has its Board or Sessions. The Host Screen opens from a Terminal's Back or `Go to Host`, until it is removed.
- Press `Go to` at the bottom, or `Board`.
- Long-press a Session card for its menu.
- Press `Options for Dev Host` on Home, or `Host Options` on the Host Screen.

## Driving it with the e2e harness

Preconditions:

- The baseline in `README.md` holds.
- The sandbox starts with Session 0 and the Sessions view on Home and the Host Screen. A suite about Topic cards takes `homeTab` and `hostScreenTabs` out of the settings to get the Board view (`e2e/topics-tab.sh`).

- **Run the real Host Server suite.** Run `bash e2e/run.sh jest:host-server`, with no simulator.
- **Open the Host.** Home shows it: `wait 'label="Options for Dev Host"'`. For the Host Screen, press a Topic, then Back once (`back_to_host` in `e2e/host-screen.sh`); `back_to_home` presses Back until Home is on top.
- **Prove a write.** After each step, a suite asks the sandbox's `muxify` or `tmux` until the Host has the change, then asserts the row.

## Gotchas

- `board-sessions` takes a part of the 345 s it took before the Board writes moved into the Host Server contract (measured, 4 runs). Run it only for Board Session changes.
- A menu item is first a cell and later a button. Wait for `role=button label="X"` before you press it.
- `close` and `New` each match two elements. Press them by role.
