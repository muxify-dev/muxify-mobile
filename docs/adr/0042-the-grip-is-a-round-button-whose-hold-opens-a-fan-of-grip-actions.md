# The Grip is a round button whose hold opens a Fan of Grip actions

## Problem

The Grip was a glass line, 6 × 48 points, at the right edge, and its hold
opened one thing: the Edge Drawer (ADR 0036). The thumb reached nothing else
there. Compose and Options sat in the Header, far from the thumb. A line does
not say that it holds more than one thing.

Gleb asked for a round, clear Liquid Glass button with several operations:
drag from the button to a drawer icon, and the drawer then works as today.
ADR 0036 records that a round button was once too visible, and went back to a
line. This change keeps the line's place, and the button is small and
quiet at rest.

## Decision

The Grip is a round button, and a hold on it opens the Fan: four Grip
actions round the button. Gleb chose each part on the planning page of
27 Nov 2026. He took the recommendation for all nine.

- **D1, the look:** a circle drawn 36 points wide, with its centre 22 points
  from the right edge, at the height of the old line: the middle of a phone,
  three quarters down an iPad. It sits low enough that the Fan's highest slot
  is inside the screen's area. The touch is a square of 44 points round it
  (React Native cannot test a touch against a circle). It replaces the band of
  28 × 110 points.
- **D9, how transparent it is at rest:** two hairline rings, a light one
  inside a dark one, and no glass, so the content under it is as it is and the
  ring shows on the terminal and on a white page. At the touch the glass
  animates to the clear style and the button fills with the accent colour
  over the hold. When the Fan opens it glows. With no glass API it is the
  rings and the fill.
- **D2, the layout:** a quarter fan. Four slots, drawn as 40 point circles of
  clear glass, 100 points from the button's centre, at 12, 11, 10 and 9
  o'clock. The finger picks a slot by direction once it is more than 44
  points from the centre, and the nearest slot wins. It lights nothing below
  the horizontal line, nor right of vertical by more than half a step (15
  degrees). The lit slot shows its name, and each change to a slot gives a
  light tick.
- **D3, the hold:** 250 ms, in place of the 400 ms of ADR 0036 D5. The drift
  allowance stays 20 points. A hold and a slide to the drawer take about as
  long as the old hold alone (an estimate on the planning page, not a measure).
- **D4, the handoff:** the 12 o'clock slot is always Destinations, which opens
  the Edge Drawer. The moment it lights, the Fan closes and the drawer opens
  under the finger, with no wait. From there the held-drawer flow of ADR 0036
  runs as it did: light rows, the Cancel Zone, the Lift Lane, the automatic
  scroll. A slide down past the drawer's panel closes the drawer and opens
  the Fan again, with nothing lit (amended 28 Nov 2026, after use: Gleb
  asked for a way back to the other actions). Destinations does not light
  again until the finger points at another slot or comes back to the dead
  centre, so the drawer does not open again under a finger on its way down.
  The Cancel Zone is no longer tinted red, and the area below the panel is
  not part of it. (Amended 2 Dec 2026, after use: the Cancel Zone and its
  "Lift here to close" pill are gone. A lift outside the panel still closes
  the drawer and picks nothing, but nothing on screen says so. A first-run
  lesson is to teach it.) A lift on another lit slot
  runs that Grip action. A lift in the dead centre, on a slot that is dimmed,
  or on no slot runs nothing. Each lift closes the Fan, and so does a touch
  that the system takes, with nothing run.
- **D5, the other three slots:** Settings chooses them as it does the Key Row
  quick actions. The catalog has Go to, Compose, Options, Keyboard, Title
  Sheet, Host Screen, Split right, Split down, New Window, Zoom Pane, Paste and
  Copy Pane text. An empty slot stays empty, an action cannot sit in two
  slots, and the defaults are Go to, Compose and Options. A screen that cannot
  run an action draws its slot dimmed. The slots never move between screens.
  (Amended 1 Dec 2026: Quick actions joins the catalog, see D10, and the
  defaults are Go to, Compose and Quick actions. Options stays in the catalog
  and in the Header's ⋯.)
- **D6, a tap:** it does nothing. Each Grip action is a hold, a slide and a
  lift.
- **D7, the Pane Swipe:** a move of 20 points before the hold ends is a drag,
  and on the Terminal Screen a sideways drag is the Pane Swipe, as before.
- **D8, a phone on its side:** it has no Grip.
- **D10, Quick actions (added 1 Dec 2026):** a Grip action whose slot, when it
  lights, hands the finger to a grid of four tiles, as Destinations hands it
  to the drawer. It exists so a Split is one gesture from the Grip, on the
  Chat View as well as on the Terminal View. Gleb chose the design on the
  planning page of 1 Dec 2026.
  - **The handoff:** the moment the slot lights, the Fan closes and the grid
    opens under the finger, with a light tick. The grid is two by two cells of
    108 × 80 points, with its lower right corner 12 points up and to the left
    of the point where the finger lit the slot, kept inside the screen's area.
    The finger starts outside the grid, so a lift at once runs nothing.
  - **The tiles:** each is a Grip action, drawn as the Fan's slots are, clear
    glass with the action's symbol and its name. The tile under the finger
    lights and ticks. A lift on a tile that can run runs it. A lift on a dimmed
    tile, outside the grid, or on a touch the system took runs nothing. A tile
    that is dimmed still lights, as a dimmed slot does.
  - **The way back:** a slide back to the dead centre of the Fan (within 44
    points of the button's centre) closes the grid and opens the Fan again,
    with nothing lit. The grid is open only while the finger points at the
    slot, so no flag is needed to keep it from opening again under a finger on
    its way down, as Destinations needs.
  - **The setting:** the four tiles are their own choice, Settings › Grip
    Actions › Quick actions, in the order of the grid, row by row from the top
    left. The catalog is the Grip actions but Quick actions, which would open a
    grid from a grid. An empty tile stays empty, an action cannot be in two
    tiles, and the defaults are Split right, Split down, New Window and Zoom
    Pane. It is separate from the Fan's slots, so an action can be a slot and a
    tile.
  - **The slot is dimmed** when the screen can run none of the four tiles, as
    on the Web View with the defaults, and then it opens no grid.
  - **VoiceOver:** the slot is not a custom action. Each tile that the screen
    can run is one, "Quick action, Split right" and so on, while Quick actions
    is in a slot.

The rest is the design of this change.

- **The anchor of the drawer is the point where the finger lit Destinations.**
  ADR 0037 D1 said the point where the finger held the Grip. The finger is now
  about 44 points above the button, so the rule that the last row is level
  with the finger would put the panel below it. The rule is the same, and only
  the anchor moves. VoiceOver has no finger and still uses the Grip's centre.
- **The Terminal Screen runs most Grip actions from its Options table.** A lift
  on Compose, Keyboard, Zoom Pane, New Window, Split or Copy Pane text does
  what the same item of the ⋯ menu does, and the slot is dimmed while that item
  is disabled. Compose says "Close composer" while the Composer is open.
  (Amended 13 Dec 2026, ADR 0070: ⋯ no longer has most of these items. The
  Grip runs them from the Pane catalog, `paneCatalog`, which keeps every Pane
  action a slot or a tile can run. The Options sheet draws ⋯.)
- **The Web View runs Go to, the Title Sheet and the Host Screen.** It has no
  Pane, no Composer and no Options table, so the rest of its slots are dimmed.
- **Options opens a sheet, not the ⋯ menu.** The header's ⋯ is a native
  `Stack.Toolbar.Menu`, which is a UIKit bar button with a menu. Expo Router
  gives it no ref and no call to open it, and UIKit has no public call to
  present the menu of a bar button. So the Options action shows the same
  `OptionsItem` table in a sheet, with the same groups and submenus, through
  one function that groups the table for both. A verb added to the table shows
  in both. The sheet counts as a sheet: the Grip is off while it is open, and
  it holds the keyboard away from the Pane. The entry that the user picks runs
  once the sheet has gone, so an Alert or the keyboard does not fight the
  dismissal.
- **The Fan holds input while it is open,** as the drawer does (ADR 0039). A
  clear layer under it takes every other touch, on a phone as well as on an
  iPad. A Selection or a sheet that opens under the Fan closes it.
- **A slot that is dimmed still lights and ticks,** and its name shows
  dimmed. A lift on it runs nothing.
- **VoiceOver:** the label is "Grip actions". Activate opens the Edge Drawer at
  once, and the drawer stays open, as before. Each other Grip action that the
  screen can run is a custom action (for Quick actions, see D10).

## Consequences

- Replaced parts of ADR 0036: "A Grip at the right edge opens the Edge
  Drawer" (it opens the Fan, and the drawer is its Destinations action), D5
  (the hold), the look of the Grip in D2, and two consequences (the band, and
  the tap in the band). The rest of ADR 0036 stays: the drawer, the pick, the
  scope, the Tabs and the old switchers. ADR 0037 D1 is amended, and its other
  parts stay. ADR 0038 stays.
- The touch is a square of 44 points, so a corner of it is a dead spot for the
  Surface and for a page, as the old band was. It is smaller than the band.
- A page in the Web View does not scroll from the button's square. A tap on it
  does nothing, and does not raise the keyboard.
- The slide to the drawer is one more move than the old hold. The Fan's
  highest slot needs 120 points above the button, so the Grip's centre cannot
  be nearer the top of its area than that.
- A trackpad click on the button does not open the Fan at once, as for the
  drawer. A pointer press is a touch to React Native, so it must be held.
- The grid is the Grip's own view, as the Fan is. Each screen passes the same
  `GripActionRuns` for the slots and the tiles, so the Terminal Screen and the
  Web View need no code of their own for it.
- agent-device draws straight lines only, and the slide to a row bends: up to
  Destinations, then left. `e2e/edge-drawer.sh` slides along one line from the
  button's lower right corner that crosses the dead centre just left of
  straight up, where Destinations lights, and goes on to the row. That line
  reaches only rows that are high enough above the finger, so the suite adds
  Windows below the rest. The bend itself is tried on a device.
  A slide to a Quick actions tile is a line too. `e2e/quick-actions.sh` puts
  Quick actions in the 11 o'clock slot, reads from the app's log where the grid
  opened, and slides on along the same line to a tile of the bottom row or, from
  the steeper start of that line, the top row. The slide back to the dead centre
  bends, and the unit tests of `navigation/grip.ts` try it.
