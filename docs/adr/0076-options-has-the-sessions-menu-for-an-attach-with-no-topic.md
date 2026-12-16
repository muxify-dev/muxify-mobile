# ⋯ has the Session's menu for an Attach with no Topic

Decided on 2026-12-16, on Gleb's request to give Sessions the options of the Topic's ⋯ menu.

> Changes in part [ADR 0070](0070-each-option-has-one-menu-and-the-topic-menu-opens-in-options.md): an Attach with no Topic had only the Pane's items in ⋯.

For an Attach with a Topic, ⋯ starts with the Topic's menu. For an Attach with no Topic, on a Board Session or on a Session in No Topic, ⋯ had only Zoom Pane, New Window and Settings. The Session is what such an Attach holds, as a Topic is for the other Attach, but its Bench, Pin and Mark items were only on the Host Screen, and its Rename and Kill items only in the Title Sheet's Session card.

## Decision

- **The Session's menu takes the Topic's place in ⋯** for an Attach with no Topic, under the Session's name, with the three tests of ADR 0070. `sessionOptionsMenu()` in `src/topics/card-menu.ts` builds it.
- **A Board Session has its card's menu**, as `cardMenu()` builds it with `place: 'options'`: Mark, Rename Session… and Move to Topic…, Bench (none on a Pinned card) and Pin or Unpin. It has no Move… and no Move Bench Line Here, which need the Board.
- **A Session in No Topic with no card has its Session Actions**: Rename Session…, Move to Topic… and Unbench. It has no Pin and no Mark: it has no card, as on the Host Screen.
- **Kill Session… is where Settle… is**: after Zoom Pane and New Window, and it asks first. After the kill the Terminal Screen shows that the Session ended, as after a kill from the Title Sheet.
- **The Window submenu does not change.** New Window opens a Window in the Session. New Window in… stays a Topic's item: it chooses a folder of the Topic.
- **A Session of the Topic that the Attach holds gets no items in ⋯.** ⋯ is the Topic's menu then, and the Title Sheet's Session card keeps that Session's Actions.
- Before the Host Server's Listing has the Session, ⋯ has the Pane's items only, as the Topic's menu waits for its card.

## Considered Options

- **Keep ⋯ with the Pane's items only.** Rejected: Gleb asked for the Session's options there, and the Session is the thing that such an Attach holds.
- **Also put the Session's Actions in ⋯ for an Attach with a Topic.** Rejected: one menu for each thing. ⋯ is the Topic's then, and the Title Sheet's Session card is the Session's home.

## Consequences

- The Session Actions of the attached Session have two places: the Title Sheet's Session card and ⋯. Each opens the same menu (ADR 0070: one menu can open at more than one place).
