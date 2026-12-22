# Under the Panes picker trial the Layout Map flashes on a Pane switch

## Problem

The trial setting "Hide the Panes picker" (ADR 0036, D6) hid the Layout Map,
because a tap on the map opens the Panes picker. So with the trial on, a
zoomed Window said nothing about which Pane was on screen after a Pane
Swipe or a pick.

## Decision

The trial removes the way into the picker, not the answer to "where am I
now". The map has two presentations:

- **kept,** with the trial off: as before. It stays on screen and a tap opens
  the Panes picker.
- **flash,** with the trial on: it shows after a Pane switch and goes 1.5 s
  after the last one, with a 200 ms fade. It takes no touch, so a tap there
  goes to the Surface.

The fade is the map's own, not `Presence`. A Liquid Glass view that mounts
under a parent at opacity 0 draws no glass, also after the parent comes to
full opacity (the Expo GlassView known issue, seen on the simulator). So the
flashed map stays mounted, the glass comes and goes by its own effect, and
only the diagram fades by opacity.

A Pane switch is a change of the active Pane from one known Pane to another,
by any route, in a Window with more than one Pane. The Pane that an Attach or
a reconnect arrives on is not a switch. The Attach says when it has arrived,
`AttachState.arrived`, because it can still move the active Pane while it
reads the Topology and goes to the Place. The Chat View shows no map, as
before.
