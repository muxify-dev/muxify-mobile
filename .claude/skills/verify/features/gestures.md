# Grip, swipes and the Edge Drawer

On the Terminal Screen, the user moves between Panes with a Pane Swipe and sees the Layout Map, and goes back with the Back Swipe from the left edge. The Grip opens its Fan, the Edge Drawer of Destinations and the Quick actions grid, also on the Web View.

Suites: `pane-swipes` `back-swipe` `edge-drawer` `quick-actions`

## Sub-features

- `pane-swipes` swipes between Panes and shows the Layout Map only for a Window with more than one Pane; under the trial "Hide the Panes picker" the map only flashes after a switch and takes no tap (`pane-swipes`).
- `back-swipe` goes back only from the left edge (`back-swipe`).
- `edge-drawer` opens the Grip, its Fan and the Edge Drawer on the Terminal Screen and the Web View (`edge-drawer`).
- `quick-actions` runs the Quick actions grid, with Zoom Pane and New Window (`quick-actions`).

## How to get to it (user POV)

- On the Terminal Screen, swipe across the Pane.
- Drag right from the left edge.
- Drag the Grip, or press `Open Terminal chooser`.

## Driving it with the e2e harness

Preconditions:

- The baseline in `README.md` holds.
- `edge-drawer` splits Window 0 in two Panes and adds a Window `logs` with one Browser Tab.

- **Run the Quick actions suite.** Run `scripts/ios-sim run iphone -- bash e2e/run.sh quick-actions`. The line reads `PASS quick-actions`.
- **Open the chooser.** `agent-device press 'label="Open Terminal chooser" enabled=true'`.
- **Prove the Pane moved.** Ask the sandbox's tmux for the active Pane in a `wait_until`, and assert the Layout Map in the tree.

## Gotchas

- A drag ends with inertia. Wait for the Pane that tmux reports, not for the animation.
- `back-swipe` takes about 205 s (measured, 2 runs).
