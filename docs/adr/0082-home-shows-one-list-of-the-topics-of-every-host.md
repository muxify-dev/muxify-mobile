# Home shows one list of the Topics of every Host

Decided on 2026-12-18, as step 4 of the Task "One list of Topics across Hosts". It builds on the sort key of the Host
(desktop ADR 0138 and ADR 0139) and the Touch hold ([ADR 0081](0081-the-touch-hold-keeps-home-rows-still.md)).

> Supersedes in part:
> - [ADR 0078](0078-home-replaces-the-host-screen.md), D1: "one section for each Host". The Board view is one list. The
>   Sessions view keeps one section for each Host.
>
> Changes:
> - [ADR 0044](0044-the-phone-draws-the-bench-line.md): the Bench line has a key, and the phone draws one Bench row for
>   the benched cards of every Host.
> - [ADR 0067](0067-a-move-across-the-bench-line-goes-next-to-the-card.md): a move can end next to a card of another
>   Host, and then the phone sends `put_card`.

## Problem

Home had one section for each Host, so a Topic of one Host could not be next to a Topic of another Host. The user thinks
in Topics, not in Hosts. The Mac now gives each card a sort key that two Hosts can compare, so the phone can put the
cards of all Hosts in one order.

## Decision

- **The phone declares the capability `sort-keys`.** A Host that has it sends `sort_key` on each card and on the Bench
  line (`unpinned.sort_key`). A key is a string of `0-9A-Za-z` that never ends in `0`, at most 64 characters, and its
  order is byte order (`src/topics/sort-key.ts`).
- **The Board view is one list**, made by `oneList` (`src/domain/one-list.ts`) from the Board of each Host that is shown:
  Pinned (the Pinned cards of every Host), the cards above the Bench line of each Host, one Bench row, and one No Topic
  row. The cards of a group are sorted by key. A tie goes to the Host id, then to the card id, so the order is the same
  on every render. There are no Host headers and no collapse in this view.
- **The Bench line of a Host splits only the cards of that Host.** A card is in the group above the line when its key is at
  or before the key of its Host's line. The Bench row opens to the benched cards of all Hosts, sorted by key. The No Topic
  row adds the counts of all Hosts, and lists the Sessions of each Host when it opens.
- **A Host with no keys is one block at the end of each group**, in the order that Host sends. A Host with no keys has no
  Bench line key, so the line splits its own cards as before. A Host with no Board lists its Sessions under its name.
- **A move takes a key between its two neighbours** and sends `put_card` to the Host of the card that moves
  (`moveTargets` in `src/domain/host-screen-move.ts`).
  - A neighbour is the card that the user sees next to the target, in the group where the card lands.
  - A card that lands above a Host's line gets a key that is not after the key of that line, and a card that lands on the
    Bench gets a key that is not before it. A target that has no key between its neighbours is not offered. This is the
    case when two keys are equal, when no key can part them, and when the new key would be longer than 64 characters.
  - A card with no key moves only among the cards of its own Host and Group, with `move_card` as before.
  - The Bench row keeps Bench and Unbench, for the Host of the card.
- **A retry of a put that the Host did not answer** shows through [ADR 0020](0020-the-topic-place-is-the-phones.md) as any
  other write. A Board Session that a put puts past the Bench line leaves the Board (desktop ADR 0139), so the retry of
  that put, with no Request id, can find no card. That `topic_unavailable` error is a success for a put past the line and
  for a card that is a Board Session.
- **One strip line shows the state of the Hosts that are not live.** It is the first row of the list and it scrolls with
  it. A Host is not live while it has a Host Problem, a failed first read, a Listing that is not updated, an install or an
  update, or a try that runs.
  - One Host: "Studio Mac · Not updated · 3 min · Try again". A Host Problem's words already name the Host, so the line does
    not repeat the name.
  - Two or more: "A, B · Not updated · Details". Details is a menu with each Host, its state and its Try again.
  - The strip is a row of the Touch hold: it shows and goes with the same wait as a row that moves the rows under it.
  - A Host with a Host Problem keeps its cards, dimmed. A tap on a dimmed card tries the Host again, as in ADR 0078.
  - While a card moves, the strip says "Moving <title>" with Cancel.
- **Each Host has a submenu in Home's ⋯ menu** with New Session, New Topic, Mark All as Read and Hide. The header of a Host
  is gone in the Board view, so its options moved here. A Host with no Topics has no New Topic and no Mark All as Read.
- **Hide.** A hidden Host shows no cards and holds no Connection. The record is `hidden` in `src/storage/records.ts`, and it
  is not `disabled`: a Host that is off is off for the whole app, and a hidden Host is only out of Home's list.
  Show is in Home's ⋯ menu and in Settings, in the row of the Host. A Home with every Host hidden says so and offers Show.
- **Go Home scrolls to the first card of that Host** in the Board view. The Sessions view scrolls to the header of the
  Host, as before.
- **One Touch hold entry for the Board.** The rows of the one list are reported as one entry, `one-list`, with the scope
  `board`. The Sessions view keeps one entry for each Host.
- **Not in this step:** the changes of Move Bench Line Here, a colour for each Host, and the Sessions view as one list.

## Consequences

- A Host that is a version behind has no keys, and its cards stay in one block at the end. The phone and the Mac need no
  other change for it.
- The Host CLI that the end-to-end suites use must have the sort keys (desktop PR #308 and PR #309). The pin
  `src/ssh/__fixtures__/host-server.commit` moves to the master commit of the desktop repository after they merge.
- A Host's options are not in the Sessions view. A Host that is hidden cannot be shown from the Sessions view, only from
  Settings or from the Board view.
- The Touch hold of the Board holds the order of the cards of all Hosts together, so a Host that pushes a change cannot
  move a card under a finger of the user, whichever Host the card belongs to.
