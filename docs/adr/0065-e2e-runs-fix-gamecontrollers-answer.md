# An e2e run fixes GameController's answer to "no keyboard"

This decision changes the e2e part of
[ADR 0043](0043-one-keyboard-snapshot-and-one-rule.md), amendment of 28 Nov
2026. The app's rule for the physical keyboard does not change.

## Problem

The iOS simulator gives two answers that no device gives together:

- With "Connect Hardware Keyboard" off (`ConnectHardwareKeyboard = 0`, the
  sandbox's state), UIKit has no hardware keyboard and shows the full software
  keyboard.
- GameController (`GCKeyboard.coalesced`) always reports the Mac's keyboard
  as connected.

The app believes GameController, so a physical keyboard is in use. Then the
full software keyboard comes up and proves that answer stale, and the
keyboard goes down again. This happens on each open and each split of a Pane.
For about a second the Composer or the Surface moves. A press, a swipe or a
hardware key in that second is lost, or iOS eats it.

About 40 suites go through this bounce, and none of them tests it. In
December most of the flakes in the full runs started in it: split-focus,
command-keys, keyboard-latch and the attach of each suite. Waits after the
bounce reduced the flakes but did not remove them, because the bounce has no
fixed length on a loaded Mac.

## Decision

In a Debug build, the native Keyboard Snapshot module reads
`Documents/muxify-e2e.json` at its creation. When the file has
`{"gameControllerKeyboard": false}`, the module does not observe GameController
and gives that answer to each check. The first check writes
`GameController first check, not connected (fixed by the e2e sandbox)` to the
Log, so a suite can prove that the fixed answer took effect. A Release build
never reads the file.

`e2e/sandbox.sh` writes the file for each suite and removes it at the end.
A suite whose catalogue kind is `seam:ios-keyboard` (physical-keyboard,
keyboard-latch and command-keys) gets no file and keeps GameController's own
answer, because it tests that boundary on purpose.

The fixed answer is the one UIKit already gives. The app then sees what an
iPhone with no keyboard sees, and the latch, `keyboardPlan` and the views all
run as they do on a device. Only one input changes, and it changes to the
value the rest of the environment already has.

`open_settled` (e2e/lib/open-settled.sh) follows the answer. With the fixed
answer, an open is settled when the Attach has settled the Keyboard Intent and
the software keyboard is where that Intent puts it. With GameController's own
answer, the rule of ADR 0043 stays: the stale report is disproved and the
software keyboard after it is down.

## Consequences

- The three boundary suites keep the bounce and its flakes. They are the only
  suites that test it.
- The real hardware path (an iPad with a physical keyboard) is still a manual
  check, as before.
- A change to the rule for the physical keyboard must keep the boundary
  suites green. The other suites no longer notice it.
