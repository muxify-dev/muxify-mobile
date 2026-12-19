# Each option has one menu, and the Topic's menu opens in ⋯

Decided on 2026-12-13, in Gleb's answers D1 to D10 on the menus proposal.

> Changes in part [ADR 0044](0044-the-phone-draws-the-bench-line.md): Move Up, Move Down and Move Bench Line Above go, and Move Bench Line Below is now Move Bench Line Here. Changes in part [ADR 0042](0042-the-grip-is-a-round-button-whose-hold-opens-a-fan-of-grip-actions.md): the Grip runs the Pane catalog, not the ⋯ menu.

> Changed in part by [ADR 0082](0082-home-shows-one-list-of-the-topics-of-every-host.md): Move Bench Line Here goes, so the place section is Bench or Unbench, Move… and Pin or Unpin.

> Changed in part by [ADR 0076](0076-options-has-the-sessions-menu-for-an-attach-with-no-topic.md): an Attach with no Topic has the Session's menu in ⋯.

The Header's ⋯ had 16 items, and the card menu had a Move submenu with four moves of one card. The same option was in two or three menus, and the Topic's options were one submenu down in ⋯. Gleb found the menus long, and he could not tell why an option was in one menu and not in another.

## Decision

- **Each option has one menu: the menu of the thing it acts on** (Topic, Session, Window, Pane). One menu can open at more than one place. The Topic's menu opens on a long press of its card and at the top of ⋯. `cardMenu()` in `src/topics/card-menu.ts` builds it for both, with `place: 'card'` or `place: 'options'`.
- **Three tests decide the items at a place.** An item shows only when it passes the first two. The third sets the order.
  1. Feasible here: the user has what the item needs at that place. Move… and Move Bench Line Here need the Board in view, so ⋯ has neither.
  2. No easier home: a place that reaches the item with fewer moves keeps it, and a harder place does not show it too. A Grip slot or a Quick actions tile is a shortcut, not a home, because Settings can remove it.
  3. Frequency here: often used items go first, rare ones last, and the items that end something last and apart.
- **The card menu starts with the place section** (D10): Bench or Unbench (none on a Pinned card), Move…, Move Bench Line Here, Pin or Unpin. Then Mark, then Edit Topic… and New Window in… (Add a Session… on a Host with no `topic-windows`, D8), then Settle… and Forget…. A Dormant card has Reopen and Start Fresh before the place section.
- **Move… is at the top level.** The Move submenu, Move Up and Move Down go. Move mode does what they did.
- **Move Bench Line Here** (D2) is the old Move Bench Line Below. It puts the line directly below the card, and shows only where that changes something. Move Bench Line Above goes: the same item on the card above does it. Above the first card that is not Pinned, only the Mac moves the line.
- **A card has no swipe.** The trailing swipe of Read and Unread goes, on Topic and Board Session cards. The menu keeps Mark as Read and Mark as Unread.
- **⋯ is the Topic's menu, then the Pane's.** For an Attach with a Topic: a section under the Topic's title with Mark, Edit Topic… (and Add a Session… on a Host with no `topic-windows`), Bench or Unbench, Pin or Unpin. Then Zoom Pane and the Window submenu, with New Window and, on a `topic-windows` Host, New Window in… (D4). Settle… is last. Forget… is only in the card menu (D3). An Attach with no Topic has the Pane's items only.
- **Out of ⋯:** Compose, Keyboard, Chat View, Split → and Split ↓ (D5), Font size − and +, Copy Pane text (D6), the Session submenu, Panes, Configure chooser, Copy log and Disconnect. Each one keeps its other home: the Grip, the Key Row, the Header's view icon, Settings, the Title Sheet's Session card, the Host Screen's Host Options and the attached Session's row.
- **Every ⋯ menu ends with Settings** (added on 2026-12-15, in Gleb's answers D5, D6 and E2 on the Sessions and menus proposal): Host Options, Options and Page Options. It is in its own section and pushes Settings over the screen. Configure chooser leaves Host Options for the Title chooser section of Settings (D4). Zoom Pane is an action, Zoom Pane or Unzoom Pane, with no tick (D6). New Window is in the Window submenu only with New Window in… beside it, and the submenu's icon is `macwindow` (E2).
- **The Grip runs a Pane catalog, not ⋯.** `paneCatalog` in `src/app/terminal.tsx` has every Pane action a Grip slot or a tile can run, the ones that left ⋯ too, so no slot goes dim. The Grip's Options sheet draws ⋯, as before.

## Considered Options

- **Logic A, the items used most closest to the finger, in every menu.** Rejected: it puts one option in many menus again, and it gives no rule for a new item.
- **Keep the Topic submenu in ⋯.** Rejected: the Topic is what the user acts on most in ⋯, so its items go to the top level.
- **Keep Move Bench Line Above.** Rejected: the same item on the card above does it, and two line moves in one menu are hard to tell apart.
- **Keep the Read swipe on Board Session cards only.** Rejected: one rule for every card is simpler, and the menu has the same item.

## Consequences

- With a physical keyboard the Key Row hides, so the Keyboard and Panes keys are not on the screen. The Grip and the Keyboard Shortcuts reach them.
- The Chat View has no Key Row. Its keyboard goes down by the Grip's Keyboard or the switch to the Terminal View.
- Copy Pane text has no touch home with the default slots: ⌘C and the Grip catalogs only. Gleb accepted that.
- `bench-line.ts` sent one move, `after` this card. The phone sent no `top` move of the line. The file is gone with Move Bench Line Here (ADR 0082).
- e2e suites that went through an item that left ⋯ go through its other home: `e2e/split-focus.sh` and `e2e/chat-composer-focus.sh` run the Grip (`e2e/lib/grip.sh`), `e2e/board-sessions.sh` the Title Sheet's Session card, and `e2e/regressions.sh` reads the row in sight from the Log.
