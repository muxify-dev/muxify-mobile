# Host Screen and Go to

The Host Screen shows one Host: the Board of Topic cards, the Sessions tab, and Go to at the bottom. The user moves Board Sessions, runs Session and Window Actions, chooses the shown lists, and sees Topics that the Host makes while the screen is open.

Suites: `go-to` `board-sessions` `session-window-actions` `chooser-settings` `jest:host-server`
Guards: `src/app/hosts/*` `src/app/chooser-lists.tsx` `src/app/move-to-topic.tsx` `src/app/rename.tsx` `src/app/session-form.tsx` `src/components/go-to-list.tsx` `src/components/host-go-to-list.tsx` `src/components/host-screen-row-view.tsx` `src/components/host-read-row.tsx` `src/components/host-write-row.tsx` `src/components/more-rows.tsx` `src/components/shown-lists-sections.tsx` `src/components/section-header.tsx` `src/domain/go-to.ts` `src/domain/host-screen*.ts` `src/domain/host-listing.ts` `src/domain/host-read.ts` `src/domain/host-write.ts` `src/hooks/use-go-to-*.ts` `src/hooks/use-host-listing.ts` `src/hooks/use-host-read*.ts` `src/hooks/use-host-write.ts` `src/hooks/use-session-actions.ts` `src/hooks/use-card-writes.ts` `src/hooks/use-row-budget.ts` `src/ssh/host-listing-feed.ts` `src/topics/board-card.ts` `src/topics/card-menu.ts` `src/topics/move-to-topic.ts` `src/topics/session-action.ts` `src/topics/tmux-order.ts` `src/topics/go-to-answer.ts` `src/topics/*session-paths.ts` `src/keyboard/go-to-request.ts`

## Sub-features

- `go-to` opens Go to and the tab control at the bottom of the Host Screen (`go-to`).
- `board-sessions` moves Board Session cards, runs their menus, and Move to Topic from the Terminal's Session menu (`board-sessions`).
- `session-window-actions` renames, kills and makes Sessions and Windows, and Mark All as Read (`session-window-actions`).
- `shown-lists` chooses the lists that the Host Screen shows (`chooser-settings`).
- `live` shows a Topic that `muxify topic new` made while the screen is open: a real `muxify server` pushes it (`jest:host-server`), and the open Host Screen shows the push (Jest, `src/topics/live-host-screen-journey.test.tsx`).

## How to get to it (user POV)

- On Home, press `Host Dev Host`.
- Press `Go to` at the bottom, or `Board`.
- Long-press a Session card for its menu.
- Press `Host Options`.

## Driving it with the e2e harness

Preconditions:

- The baseline in `README.md` holds.
- The sandbox starts with Session 0 and the Sessions tab. A suite about Topic cards takes `hostScreenTabs` out of the settings to get the Board tab.

- **Run the real Host Server suite.** Run `pnpm e2e:host-server`, with no simulator.
- **Open the Host.** `agent-device press 'label="Host Dev Host"' --settle`, then `wait 'label="Host Options"'`.
- **Prove a write.** After each step, a suite asks the sandbox's `muxify` or `tmux` until the Host has the change, then asserts the row.

## Gotchas

- `board-sessions` is long, about 345 s (measured, 4 runs). Run it only for Board Session changes.
- A menu item is first a cell and later a button. Wait for `role=button label="X"` before you press it.
- `close` and `New` each match two elements. Press them by role.
