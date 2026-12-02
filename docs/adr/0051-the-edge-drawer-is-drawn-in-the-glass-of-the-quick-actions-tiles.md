# The Edge Drawer is drawn in the glass of the Quick actions tiles

## Problem

The Fan's slots and the Quick actions tiles are clear glass with a dark film
and a white rim, and Gleb likes how they look. The Edge Drawer opens from the
same hold, but it looked like a settings sheet. Its panel had regular glass,
but opaque grey or white grouped cards covered most of it, and a 35 % black
scrim was behind it on a phone. The splits in the Quick actions grid were in
the top row, which is the row farthest from the finger.

## Decision

Gleb chose each part on the planning page of 1 Dec 2026:

- **The look of the drawer:** one panel of clear glass with the tile's film
  and rim. The rows have no fill. A glass card for each Session was
  recommended, because it keeps the grouped list. Gleb chose the one panel.
  A glass tile for each row was rejected, because it puts a glass view in
  each row of a list that scrolls under the finger.
- **The colours:** the tile's dark film and white text in both appearances,
  so the Fan, the grid and the drawer look the same. A lit row has the full
  accent, as a lit tile has. The row on screen keeps its accent tint at 28 %
  (the tint of the row on screen).
- **The scrim on a phone:** 15 % in place of 35 %. "Lift here to close" sits
  on a glass pill, so it reads on a white page. (Amended 2 Dec 2026: the pill
  is gone, and the scrim stays at 15 %.)
- **One glass layer:** the Fan's slots, the Quick actions tiles and the drawer
  draw the same layers from one component, `GripGlass`.
- **The Quick actions default:** Zoom Pane and New Window on top, Split down
  and Split right below. Split right is in the nearest tile. The Key Row's ⌘
  grid gets the same split order: Paste and Go to on top, Split down and
  Split right below.
- **Saved choices:** a saved list of tiles stays as it is. Restore Quick
  actions removes the saved value, so the grid follows the defaults, now and
  after later changes of them. Before, Restore saved the default list, and a
  later default did not reach that user.

## Consequences

- A user who tapped Restore before this change keeps the old order until
  they tap Restore again.
- The drawer's rows lose the edges of their cards. Sessions stay apart by
  their headers.
- The drawer no longer follows the Theme's light sheet colours. Its text is
  white on the film, also in a light Theme.
