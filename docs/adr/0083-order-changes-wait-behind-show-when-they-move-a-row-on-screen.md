# Order changes wait behind "N changes · Show" when they move a row on screen

> Changed by [ADR 0087](0087-a-hosts-state-shows-on-its-cards-and-in-the-bar-not-in-a-row.md): there is no strip line, so
> the strip-line slot, its words and its "does not end a wait" rule below no longer apply.
>
> Changed by [ADR 0088](0088-waiting-order-changes-show-in-the-status-button-not-in-a-pill.md): there is no pill. The count is a
> badge on the status button, and Show is in its menu.

Decided on 2026-12-18, as step 5 of the Task "One list of Topics across Hosts". It extends the Touch hold
([ADR 0081](0081-the-touch-hold-keeps-home-rows-still.md)) for the one list of
[ADR 0082](0082-home-shows-one-list-of-the-topics-of-every-host.md). It is a new ADR and changes neither of them in
place: ADR 0081 stays true for a finger (nothing moves under it), and ADR 0082 stays true for the list. This ADR adds a
rule on top of both, and it names the cases where it replaces the 0.5 s settle of ADR 0081.

## Problem

With one list for every Host, a Host's order changes (a Topic moves, a Host sorts a card up) come at any time. The Touch
hold of ADR 0081 keeps the rows still under a finger, but a change that comes while the finger is off moves the rows
after 0.5 s. A user who reads the list loses the row that they read. A change of rows that the user cannot see moves
nothing that they read, and it needs no care.

## Decision

- **On screen** means the rows in the viewport. A change to a row above them counts too, when it would move them: a row
  that goes in or out above the viewport, or a row above whose height changes, shifts the visible rows.
- **A pure function decides** (`orderWait` in `src/domain/order-wait.ts`): from the rows that show (`shown`), the newest
  rows and the ids that are on screen, it answers `apply` or `wait`, and for `wait` the Hosts and N. A card whose
  height changes, at or above the last row on screen, is a change of that card, and counts in N. It applies when:
  - no card changed (a mark or a name moves nothing). The strip line's slot is no part of an order: it is left out of
    both sides;
  - no row on screen is in the change, or the visible rows stay a contiguous run in the newest order with the same heights
    above them. A card that moves counts as one change (the longest rising run of the sequence is what stays).
- **A change that waits shows a pill over the top of the list**: "{Host} · N changes · Show", or with two or more Hosts
  "{Host}, {Host} · N changes · Show" ("1 change" is singular). Its accessibility label is "Show N changes from {Host}".
  The pill is an `Overlay` of the scroll view (`OrderWaitPill`), not a row in the list: it moves no row when it comes
  or goes, and it shows wherever the list is scrolled to. A tap on it applies all the waiting changes, and so does a pull to refresh (ADR 0085), for every Host that waits, by the same `show`. The rows on
  screen do not move until then, however long it takes.
- **The strip line is for the Host's state only** (ADR 0082): its real words (the problem, Try again, the spinner) in the
  first row, and "Moving …" while a card moves. It never says "N changes". The pill and the line are independent, so a
  Host that is not live and a wait show both.
- **A change of the strip line slot does not end a wait.** When a Host's state line comes or goes, the rows below it shift
  by one line, and that shift goes through as ADR 0082 has it (the line is part of the builder, so it is the newest at
  once). The waiting changes keep waiting.
- **A tap on a card that the Host removed** while changes wait applies them instead of opening the card, which is gone,
  and the App Log says so.
- **Leaving Home applies the waiting changes.** Another screen over Home, the app in the background, or a change of the view
  (Board to Sessions) applies them, because nothing on screen is left to protect. The view that is left forgets its rows, so
  a return draws the newest.
- **The user's own move applies at once** (ADR 0081), and a finger down or a slide still holds every change, whatever the
  verdict. A choice that the finger held (a refresh, a write's answer, the Bench opened, a move) shows at the lift, not
  behind the pill.
- **The hold keeps each Host's Listing, not one row array.** The Board's list is built from the Listing of each Host
  (`oneList`), and the Touch hold keeps the Listing of each Host that is on screen (`reportList`) and draws the rows that
  the builder makes of those. So everything that applies a Host's change acts on that Host alone:
  - the user's own write to Host A, its answer, and the `OWN_PUSH_MS` (3 s) window after it adopt A's newest Listing only.
    A Session Action that the user picks from a menu (Bench, Unbench, Remove from Topic, Mark All as Read, and the rest that
    write to the Host) is such a write: its answer counts like a card's, so the Board shows its result at once;
    The window is A's: a reorder of Host B in the same 3 s waits, and so does one that was already waiting.
    The Listing that follows the answer is the write's own result, since a Host can send it after the answer;
  - a refresh adopts the Listing of its Host only. The count that says so goes up for that Host's own feed, so a
    Host that is hidden or whose feed mounts again adopts nothing;
  - the user's own choices that no Host makes (the Bench opened, a collapse, the strip line) are part of the builder and
    show at once, with the Listings that are on screen: a Host's waiting change stays waiting. A move is such a choice: its
    targets are made of the rows that are drawn, with the keys of those rows, so the card lands between the two rows that the
    user sees around the target. Its start, its end and its Cancel adopt no Host's Listing, and the write of the move is the
    user's own write to the card's Host;
  - a Host that the hold has not seen shows at once, and one that is gone is dropped at once.
- **Marks, names and notes** are as ADR 0081 says: a mark applies at once. A height change counts as a move.
- **A refresh is a refresh the user saw.** The first push of a Listing after rows that the user saw as old replaces
  them at once, like the user's own arrival: the cached Listing of an app start, and a Host that the strip showed as not
  live (`nextRefresh`, kept by each Host's feed). A new subscription where the Host stays live and no line shows is no
  refresh: what it changes goes through the wait. A Host that was never seen has nothing to refresh, so its cards wait
  like any change.
- **The viewport is asked, not watched.** Each row of the lazy list could send an event on every scroll, which costs a
  bridge event for each row for each frame. Instead `viewportProbe` (`src/domain/viewport-probe.ts`) asks once, when a
  change could wait, when a touch ends, and when the app scrolls the list (Go Home, Go to): the rows add `onGeometryChange` only while it asks, send their frame, and the
  probe ends when no frame has come for 80 ms, or at 1.5 s. The scroll view tells its frame (`onGeometryChange`) all the
  time, which changes with the layout and not with a scroll. One answer serves every later change until the list scrolls,
  draws other rows or gets another frame. When no row answers, nothing is known and the change applies.
  The `onAppear` and `onDisappear` modifiers say nothing of the screen: the lazy stack realizes every row it holds.
- **The App Log says it** with the tag `touch-hold`: "N rows are on screen (T ms)", "1 change of <Host> wait behind
  Show", and "the move shows after T ms (Show | Home is not on screen | settled)".

## Not in this step

- The Sessions view stays under the Touch hold alone: only the Board's one list has the pill.
- A Host's state line is still the first row and scrolls with the list. It shifts the rows by one line when it comes or
  goes, as ADR 0082 has it.

## Consequences

- A change that could wait is slower to apply by the time of the probe (about 0.1 to 0.5 s, 0.5 s on the iPad simulator),
  because the verdict needs the frames.
- `useRowHold` needs the description of a row (`describeSectionRow`: its Host, and whether it is the line's slot). A list
  that is not the Board's passes none and keeps ADR 0081 as it was.
- The end-to-end suites `order-wait` and `order-wait-ipad` need the Host CLI with sort keys, as `one-list`.
