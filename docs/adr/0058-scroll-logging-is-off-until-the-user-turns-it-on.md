# Scroll logging is off until the user turns it on

The Chat View of the app still jumps at random times, and the Log says nothing about scrolling. ADR 0010 keeps Scrollback positions out of the Log per event, because a Log full of them holds nothing else. That rule is right for a Log that the user copies after a failure. It leaves no way to find a jump, which has a cause in a few seconds before it: a row that measures again above the view, a row that comes while keep-still holds the place, a Composer that grows, a keyboard that comes, or code that asks the list to scroll.

We decide that a Setting, **Scroll logging**, lets the user turn on scroll lines in the Log. It is off by default and the app keeps it across launches. It is in Settings, under Diagnostics, with a footer that says what it records and why it is off by default.

- **One gate.** `ScrollLog` (`src/diagnostics/scroll-log.ts`) is a sink over the Log. While the Setting is off it records nothing. A change of the Setting makes one line, `scroll logging on` or `off`, so a reader sees the span. Callers ask `on()` before they build a line, so the Setting off costs one read.
- **A model of one scroll view.** `createScrollWatch` (`src/diagnostics/scroll-watch.ts`) follows what the native list reports and decides nothing. A step of more than 40 points between two scroll events, with no finger and no fling, is a **jump**. It is always recorded, with the offset before and after, the content height and its change, the viewport, and the cause: a programmatic scroll that came less than a second before, or "no cause seen". Scroll events while a finger or a fling moves the list make at most one line a second. Content height changes make at most one line each 500 ms. The rows that came or went are counted against the view (newer, inside, older), with up to three keys. A row above the view that measures again, a change of keep-still, the keyboard and the Composer height each have a line.
- **The Chat View and the Scrollback.** The Chat View has one watch for each mounted view. The Pane view records its own `back`: a change by the user at most once a second, and each change that is not the user's (a typed key, a Key Row key, a tap, Jump to latest, a new Surface) always, with its cause.
- **Positions and keys, never text.** The lines hold offsets, heights, counts and row keys such as `entry 123`. They never hold the text of a message, Pane content or a keystroke, as ADR 0010 requires.
- **No change to scrolling.** The watch adds no View and moves no list. The Chat View's cells keep the list's own View, and only report their height.

## Considered Options

- **Always on, throttled.** Rejected: the lines still fill a Log of 2000 lines, and a user who does not chase a jump pays for it.
- **Record only a jump, with no Setting.** Rejected: the cause of a jump is mostly what happened before it, such as a row that measured again or a keyboard that came. A line at the jump alone does not hold it.
- **A debug build only.** Rejected: the jumps come on the user's own phone, in real use, in a build that the user installed.

## Consequences

- With the Setting on, a long session fills the Log faster, and an older line leaves the ring sooner. The user turns it on to chase a jump and off after.
- The watch follows the offset, the sizes, the rows, the visible keys and the row heights while the Setting is off, and only its lines wait for the Setting. Turning it on in the middle of a view gives right numbers at once, and the first rows change after it is a diff against the rows then on screen.
- The list reports which rows are in view for the watch, also while the Setting is off.
