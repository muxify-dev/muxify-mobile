# Order changes wait behind "N changes · Show" when they move a row on screen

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
  rows and the ids that are on screen, it answers `apply` or `wait`, and for `wait` the Hosts and N. It applies when:
  - no card changed (a mark or a name moves nothing), or the strip line is the only row that changed;
  - no row on screen is in the change, or the visible rows stay a contiguous run in the newest order with the same heights
    above them. A card that moves counts as one change (the longest rising run of the sequence is what stays).
- **A change that waits shows "{Host} · N changes · Show"** in the strip line slot (the first row, at most one line).
  With two or more Hosts: "{Host}, {Host} · N changes · Show". "1 change" is singular. Show applies all the waiting
  changes. The rows on screen do not move until then, however long it takes.
- **A change that moves no row on screen applies by itself**, after the rules of ADR 0081: never under a finger, and 0.5 s
  after the last move (2 s at most).
- **When the strip line has a Host's state, the Host's state wins.** The line is one line. A Host problem is what the user
  must act on, so it keeps the words of the line, and Show is in Details (the menu of the line) as
  "{Host} · N changes · Show". With one Host that is not live and a wait, the line says "{Host} · Not updated · Details"
  and Details holds Try again and Show. While a card moves ("Moving …") the wait is not shown, and the move holds the
  line.
- **A change of the strip line slot ends the wait**: when a Host's state line comes or goes, the rows below it shift by a
  line, so all waiting changes apply with it (the hold's rule for the strip, ADR 0082).
- **Leaving Home applies the waiting changes.** Another screen over Home, the app in the background, or a change of the view
  (Board to Sessions) applies them, because nothing on screen is left to protect. The view that is left forgets its rows, so
  a return draws the newest.
- **The user's own move applies at once** (ADR 0081), and a finger down or a slide still holds every change, whatever the
  verdict.
- **Marks, names and notes** are as ADR 0081 says: a mark applies at once. A height change counts as a move.
- **A refresh is not a wait.** The first Listing of a Connection after a cached one (the app shows the Listing it saved
  until the Host answers) replaces the cached rows at once, like the user's own arrival. A list that the user has not
  read yet has nothing to protect.
- **The viewport is asked, not watched.** Each row of the lazy list could send an event on every scroll, which costs a
  bridge event for each row for each frame. Instead `viewportProbe` (`src/domain/viewport-probe.ts`) asks once, when a
  change could wait and when a touch ends: the rows add `onGeometryChange` only while it asks, send their frame, and the
  probe ends when no frame has come for 80 ms, or at 1.5 s. The scroll view tells its frame (`onGeometryChange`) all the
  time, which changes with the layout and not with a scroll. When no row answers, nothing is known and the change applies.
  The `onAppear` and `onDisappear` modifiers say nothing of the screen: the lazy stack realizes every row it holds.
- **The App Log says it** with the tag `touch-hold`: "N rows are on screen (T ms)", "1 change of <Host> wait behind
  Show", and "the move shows after T ms (Show | Home is not on screen | settled)".

## Not in this step

- The Sessions view stays under the Touch hold alone: only the Board's one list has a line slot that can say it.
- The line is the first row. A user who has scrolled away from the top does not see it, and the rows do not move until they
  go to it or leave Home. A line that comes at the top shifts the rows by one line. This is a known limit of a line in the
  list, taken for the one slot of ADR 0082.

## Consequences

- A change that could wait is slower to apply by the time of the probe (about 0.1 to 0.5 s, 0.5 s on the iPad simulator),
  because the verdict needs the frames.
- `useRowHold` needs the description of a row (`describeSectionRow`: its Host, and whether it is the line slot). A list
  that is not the Board's passes none and keeps ADR 0081 as it was.
- The end-to-end suites `order-wait` and `order-wait-ipad` need the Host CLI with sort keys, as `one-list`.
