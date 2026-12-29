# One set of rules for every e2e seam

## Problem

An e2e suite drives a Debug build on the iOS simulator. In December, most
flakes in the full runs came from the simulator or from the tools, not from
the app:

- GameController reports the Mac's keyboard, but UIKit has no keyboard.
- A tap during a transition is lost, and the accessibility tree does not show
  that the screen still moves.
- A file that an agent saves remounts the screens under a suite through Fast
  Refresh.
- The simulator loses a hardware key that XCUITest presses, before the app
  gets it (#188).

To remove these flakes, we added e2e seams: places where a run changes or
reads the app in a way that a user's run does not. Each seam was decided
alone. When there is no common rule, a seam can change what the app does on a
device, or hide a real bug, and the next person cannot see which seams exist.

## Decision

An e2e seam is a change that an e2e run makes to the app or to its
environment, or a report that the app gives only to an e2e run. Each e2e seam
obeys these rules:

1. **Only Debug, only by a file of the run.** The app code of a seam is in
   `#if DEBUG`, or it reads a Debug-only file. The seam is on only when
   `e2e/sandbox.sh` writes its file in the app's container
   (`Documents/muxify-e2e.json`, `Documents/muxify-ui-state`) or its
   setting. The sandbox removes the file, or puts the setting back, at the
   end. A Release build and a run by hand pay nothing.
2. **A state that a real device can have.** A seam that changes an input
   gives the value that the rest of the environment already gives, or that a
   device gives. It never gives a state that no device has. An iPhone with no
   keyboard and a Release build with no Fast Refresh are real states.
3. **It says what it does.** A seam in the app code that changes the app writes one line to
   the App Log the first time it acts, for example `(fixed by the e2e
   sandbox)`. A seam that reports writes to the App Log. It writes to its own
   file only when a suite must read it before the JS thread can write it.
4. **The boundary keeps the real behaviour.** A seam does not apply to the
   suites that test what it changes. These suites have the catalogue kind of
   that boundary (`seam:ios-keyboard`) and keep the real answer, with its
   flakes.
5. **A report tells, it does not retry.** A suite can use a seam's report to
   tell a fault of the tools from a fault of the app. Then the verdict is
   TOOL (e2e/failure_cause.py). A seam never makes a suite try a step again.

### The seams

| Seam | Turned on by | What it does | Boundary suites |
| --- | --- | --- | --- |
| Link Faults (ADR 0114) | `Documents/muxify-e2e-link-fault.json` in a Debug sandbox | `link_fault on connection.drops` ends the Connection. `link_fault off connection.drops` lets it return. Each command waits for its own App Log line. For launch, use `link_fault prepare` and then `link_fault_wait on` with the same name | The real SSH suites start no Link Fault |
| GameController's answer ([ADR 0065](0065-e2e-runs-fix-gamecontrollers-answer.md)) | `"gameControllerKeyboard": false` in `muxify-e2e.json` | The Keyboard Snapshot gives "not connected", the answer that UIKit gives | `seam:ios-keyboard` |
| Key log (#229) | `"keyLog": true` in `muxify-e2e.json`, in every suite | Writes each hardware key's press and release to the App Log, tag `keys`. command-keys uses it for the TOOL verdict of a lost key (#235) | none: it only reports |
| UI state watch (`modules/diagnostics/ios/UiStateWatch.swift`) | `Documents/muxify-ui-state` exists before the app starts | Writes `quiet` or `busy <what moves>` on each change. `e2e/lib/agent-device.sh` reads it before each press | none: it only reports |
| Fast Refresh off (#230) | The sandbox sets `RCTDevMenu.hotLoadingEnabled` to false in the app's preferences | A saved file does not remount the screens under the suite | none: a Release build has no Fast Refresh |

A new seam gets a row in this table, in the same PR.

## Consequences

- A person who reads a flaky suite can find in one table every way in which
  the run is not a user's run.
- A flake that comes from the simulator or the tools, and that a seam cannot
  remove, gets a TOOL verdict from a report. It is not hidden by a retry or a
  sleep.
- The boundary suites keep the flakes of the boundary they test. A fix there
  goes into the app or into the suite. It does not come from a seam.
- The real hardware path (an iPad with a physical keyboard) is still a manual
  check.
