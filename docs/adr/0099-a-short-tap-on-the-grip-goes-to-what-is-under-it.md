# A short tap on the Grip goes to what is under it

## Problem

The Grip's square of 44 points took every touch that landed in it (ADR 0042,
D6: "a tap does nothing"). A link or a control under the square could not be
tapped: the glass flashed, and nothing opened. Gleb asked that a quick tap
there go to what is under the Grip, and that the Grip's animation wait, so
that a short tap shows nothing.

iOS picks the view of a touch at touch-down, and the touch stays with that
view to its end. So the Grip could not hand a touch on after it took it.

## Decision

Gleb chose both parts on the planning page of 19 Dec 2026.

- **D1, native pass-through.** The square is a native view,
  `modules/grip-touch`, that takes no touch, so each touch goes to the view
  under it from the touch-down. A recognizer on the window watches the
  touches that start in the square. It begins on the hold (250 ms, under
  20 points of drift) or on the drag (20 points), and then iOS cancels the
  content's touch. Each other recognizer that sees the touch waits for it to
  fail, so a page or the Surface does not scroll from the square. On a short
  lift it fails, and the content's own tap runs: a real tap, with no replay
  per view. The JS Grip, `components/edge-grip.tsx`, draws the button and
  runs the Fan, the Edge Drawer, the grid and the Pane Swipe from what the
  recognizer says: `down`, `pass`, `hold`, `drag`, `move`, `lift`, `cancel`.
- **D2, wait, then fill.** The Grip shows nothing for `GRIP_SHOW_MS`
  (150 ms) after the touch-down. Then the glass comes in, and the tint fills
  up to the hold. A short tap shows nothing on the Grip.

The rest is the design of this change.

- **The recognizer is on the window,** outside React Native's root view.
  React Native's touch handler gives way to such a recognizer when it begins
  and cancels its touches, so a React Native responder under the Grip, the
  Terminal Screen's mouse layer, gets `onResponderTerminate` when the Grip
  takes the touch. The mouse layer starts its own scroll only past the same
  20 points, so the Grip's drag begins at the same slop on every screen.
- **The Grip's square is only for the screen it is drawn on.** A touch is the
  Grip's only when nothing drawn above the Grip is under the finger: not a
  sheet, not a screen on top, not the Edge Drawer.
- **The native side decides the hold and the drag.** The JS Grip has no hold
  timer of its own. `GRIP_HOLD_MS` and `GRIP_SLOP` go to the native view as
  props, so the numbers stay in `navigation/grip.ts`.

## Consequences

- Replaced parts of ADR 0042: D6 (a tap does nothing), the look at the touch
  in D9 (the glass and the fill now start after the wait), and the
  consequences "a corner of the square is a dead spot for the Surface and for
  a page" and "a tap on it does nothing".
- The view under the Grip sees the touch-down of a hold or a drag, then a
  cancel: a page gets `touchstart`, then `touchcancel`.
- The mouse layer can send at most the wheel of the one move in which the
  finger passes 20 points, before the Grip's drag cancels its touch.
- VoiceOver is as before.
- Step 4 of `e2e/open-links.sh` proves a tap on a link under the Grip in a
  mouse Pane, on the Surface and in the Web View, and that a hold there opens
  the Fan and not the link. It is a step of the link-tap suite because the
  Grip's own entry in `e2e/catalogue.json` has its two suites.
