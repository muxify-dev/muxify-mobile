# e2e suites

The suites drive the Debug app on one iOS simulator with `agent-device`, against
a throwaway Host that `e2e/sandbox.sh` makes on this Mac. `pnpm install` gives
the one version of `agent-device` that they work with, and
`e2e/lib/agent-device-path.sh` says why it is pinned. They follow the same
rules as the desktop repo's tests (`docs/test-strategy.md` here, which links
to the shared rules).

## Run them

```sh
scripts/ios-sim run iphone -- bash e2e/run.sh              # every iPhone suite, more than an hour
scripts/ios-sim run ipad -- bash e2e/run.sh                # every iPad suite
scripts/ios-sim run iphone -- bash e2e/run.sh go-to header # some suites
scripts/ios-sim run iphone -- bash e2e/run.sh --failed     # the suites that failed last time
scripts/ios-sim run iphone -- bash e2e/run.sh --no-jest    # every iPhone suite that needs the simulator
bash e2e/run.sh jest:control-mode                          # a jest: suite: no simulator, no scripts/ios-sim
scripts/ios-sim run iphone -- env MUXIFY_E2E_TIME_SCALE=2 bash e2e/run.sh --repeat 5 header  # a suite 5 times
bash e2e/run.sh --list                                     # the suite names
```

`e2e/run.sh` runs one suite at a time, because all suites share the simulator.

`scripts/ios-sim` gives the simulator to one agent at a time, so two agents
never drive it together, and `make full-run` waits for it the same way. Run it
from the repo. It uses an "iPhone 17" and an "iPad Pro 11-inch (M5)" on the
newest iOS runtime. Make the two simulators once:

```sh
xcrun simctl create "iPhone 17" com.apple.CoreSimulator.SimDeviceType.iPhone-17 <newest iOS runtime>
xcrun simctl create "iPad Pro 11-inch (M5)" com.apple.CoreSimulator.SimDeviceType.iPad-Pro-11-inch-M5-12GB <newest iOS runtime>
```

Do you have a tool of your own that reserves a simulator? Use it in place of
`scripts/ios-sim`: the suites and `scripts/build-app.sh` run on the simulator
in `SIMULATOR_UDID`.

`xcrun simctl list runtimes` names the runtimes. `scripts/ios-sim cleanup` makes the two
simulators too, but it deletes every other simulator and every older runtime.

Each `agent-device` call of a suite goes to a server that `e2e/sandbox.sh`
starts for the suite (`e2e/lib/agent-device.sh`). The server keeps spare
agent-device processes that have loaded the CLI already, so a call does not
wait for Node to start. Each call still runs in a process of its own, which
exits when the call ends, as the binary does. When the server does not start,
each call runs the binary.

A suite runs on the iPhone simulator. A suite that proves what shows only on an
iPad has the line `# e2e device: ipad` in its header, and runs on the iPad
simulator. `e2e/run.sh` with no names runs the suites of the simulator it gets,
and does not start a named suite on the other one. The full run on master
(`make full-run`, `scripts/full-run.sh`) runs both.
Before each suite it closes every agent-device session on the simulator, also
one that another workspace left (`scripts/ios-sim run` gave the simulator to this run),
dismisses a system alert and stops the app. Each run keeps its evidence in
`build/e2e/runs/<run>/`: the output of each attempt, and for each failure a
screenshot, the accessibility tree and the app's logs.

The Host CLI is the one that `(cd ../muxify-shell && make host-cli)` builds.
When the desktop repo is somewhere else, set `MUXIFY_HOST_CLI_DIR` to its
`build/host-cli` folder. The sandbox does not start, and the Jest suites of a
real Host Server fail at once, when the build is missing or older than the
desktop commit in `src/ssh/__fixtures__/host-server.commit`, the protocol that
the app's tests are written against (`e2e/host_cli.py`). An older Host Server
fails suites far from the cause: a missing menu item, a Chat View that never
comes. After a pull of the desktop repo, build the Host CLI again.

A suite also does not start when a newer Host CLI is on `cli-latest`, because
the app would install that one during the suite. `make full-run` checks this
once, when it starts. Then the app and the suites take the Host CLI from
`MUXIFY_HOST_CLI_DIR` until the run ends, so a release during the run does not
fail it.

On Linux, the Jest suites of a real Host Server run the Linux binary,
`muxify-linux-<arch>`, and need no Mac binary. The desktop CI runs
`pnpm e2e:host-server-contract` that way on each push to its master, against
the Host CLI of that push, before it publishes the Host CLI to phones. So a
change of the contract here that the real server does not keep stops the
desktop publish.

The suites run in a random order, and the run prints its seed. A suite that
fails only after another suite has an order bug, not a flake:
`MUXIFY_E2E_SEED=<seed> scripts/ios-sim run iphone -- bash e2e/run.sh` gives the same
order again. A speed suite (catalogue kind `perf`) runs after all the others,
so their load does not change what it measures.

## Verdicts

| Verdict | Meaning |
|---|---|
| PASS | It passed. |
| FLAKY | It failed, then passed when it ran again. It fails the run, unless a known-flake record at the suite excuses it. |
| FAIL | It failed in every try, or it passed with an open escape record. |
| TOOL | It failed with a signature that agent-device caused, not the app or the suite (`e2e/failure_cause.py`). It gets no second try. The run fails, because the suite proved nothing, and the full run does not count it as a failure of master: it counts TOOL failures for each suite in `tool-failures.tsv` of its state folder, for a report to the agent-device maintainers. |
| XFAIL | It failed, as its open escape record says. The run does not fail on it. |

A run of every suite runs a failed suite once more, unless its log shows a
cause outside the suite that a second try does not change: the simulator's
keyboard state, a simulator that another agent-device session holds, an old
Host CLI build, or a full disk (`e2e/failure_cause.py`). Such a suite gets FAIL at once, and
`summary.txt`, `results.json` and the full run's issue give the cause. A run
of named suites is the loop of an edit: there, a second try doubles the wait for a failure and
hides a flaky suite, so it runs a suite again only when a known-flake record
matches the failure.

A suite that failed after this Mac slept gets one second try in every run,
and a pass then is PASS, not FLAKY: a sleep stops the app and the suite's
clock together, so the first try proved nothing (`e2e/slept.py`). The same
holds when the simulator stopped starting processes: on a Mac with a high
load, every process it starts can wait for minutes, the app and the daemons
that the app asks for alike (`e2e/spawn_stall.py`). The cause
goes to `results.json`, and the time of a suite that a sleep made longer is
not judged. To run the failed suites of the last run again, run
`scripts/ios-sim run iphone -- bash e2e/run.sh --failed`.

**A suite has a time limit.** A suite that passes, but takes longer than its
limit in `e2e/timing.json`, gets a SLOW line: a warning, and the run does not
fail. A suite that became slow is a regression in the app or in the suite. The
limit is 1.5 times the median of the suite's passes. When the 1-minute load at
the suite's start or end is above the CPU count, the run does not judge its
time. When a suite becomes slower on purpose, run
`python3 -I e2e/timing.py update` after a run and commit the new limit with
the change. To find which steps of a suite take the time, run
`python3 -I e2e/timing.py steps [<run>]`: each line of a suite's log starts
with the seconds since the suite's start, and `steps` lists the longest gaps.
`e2e/timing.py` has the details.

**A suite opens a Session with `attach_session`, never with its own copy.**
`e2e/lib/attach.sh` goes from Home to the Terminal Screen and returns only
when the open has settled. On the simulator the open raises the keyboard and
drops it again about a second later (ADR 0043), and a press in that second is
lost. `pnpm lint` fails a suite that defines `attach()`.

**A known-flake record is a debt, not a permission.** When you cannot fix a
flake yet, write its record at the suite, in comment lines:
`# known-flake symptom:` (a regex of the failed try's output), `cause:`,
`certainty:` (known, likely or guess), `remedy:`, `reruns:` (1 or 2) and
`seen:` (the date and the run) and `issue:` (the GitHub issue that owns the
flake, as `#168`). A record in `e2e/sandbox.sh`, `e2e/wait.sh` or
`e2e/lib/` applies to every suite. `e2e/known_flakes.py` has the details, and
`pnpm lint` fails a record with a bad field or one not seen for 30 days. When
a record excuses a FLAKY suite, the run prints the `seen` value to write.

**An escape gets a record at the test that now reproduces it.** An escape is
a bug that a full run, a review or a user found after its change merged. Write
the test at the cheapest layer that can see the bug, with comment lines just
above it: `// escape date:`, `bug:`, `found:` (full-run, review or user),
`layer:` (the layer that should have caught it: lint, unit, contract, harness,
e2e or live) and `state:` (open or fixed). While the bug is open, a Jest test
is `it.failing(`, an expected failure and never a skip, so the fix must also
set the record to fixed. An e2e suite takes `# escape` lines anywhere in its
file. An open one also has `# escape fails:`, text of the `FAIL:` line that the
bug gives: the suite gets XFAIL only when it fails with that line, and FAIL when
it fails at another step. A fixed record stays. `pnpm escapes` lists
them by layer, and `pnpm lint` checks them (`e2e/escapes.py`).

**A FLAKY suite is a bug to fix, not noise.** Fix it at its root cause, and
ask whether it needs a test seam: `docs/test-strategy.md` has the rules, and
how to prove a fix.

**A run fixes GameController's answer to "no keyboard".** The simulator's
GameController always reports the Mac's keyboard, while UIKit has none, and
the app's proof that the report is stale moves the keyboard on each open and
split. So `e2e/sandbox.sh` writes `Documents/muxify-e2e.json`, and a Debug
build takes the answer from it, as UIKit gives it (ADR 0065). The app's Log
says `(fixed by the e2e sandbox)` at its first check. A suite of catalogue kind
`seam:ios-keyboard` keeps the real answer, because it tests that boundary.
`MUXIFY_E2E_REAL_GAMECONTROLLER=1` keeps the real answer for every suite.
The same file turns on the key log: the App Log then has each hardware key's
press and release, with the tag `keys` (`key 0x04 down`, `key 0x04 up after
0.08 s`). A release that comes late lets iOS repeat the key.
[ADR 0066](../docs/adr/0066-one-set-of-rules-for-every-e2e-seam.md) has the
rules for every e2e seam and a table of the seams.

## Flaky issues

`make full-run` keeps one GitHub issue for each FLAKY suite (`scripts/flaky_issues.py`). The issue is the work item of a person who fixes the flake. The same rules hold in the desktop repo. Here the check is the suite, because the verdicts are per suite.

- The issue has the label `flaky` (the run makes the label when it is missing), the title `Flaky: <suite>`, and the marker `<!-- muxify-flaky: <suite> -->` in its body. The run finds the issue by the marker, so a suite never has two issues.
- Each full run that sees the suite FLAKY rewrites the issue body: first seen, last seen, times seen, the first failure symptom, and the run and the master commit. It adds no comment. A run counts once.
- When the issue is closed and the suite is FLAKY again, the run reopens it with one comment that says the flake came back.
- A person closes the issue with the PR that fixes the flake. The full run never closes an issue because the suite passed.
- A full run with no limit closes an open issue, with a comment, when its suite is not in `bash e2e/run.sh --list` any more. A run that `MUXIFY_FULL_RUN_SUITES`, `MUXIFY_FULL_RUN_DEVICES` or `SUITE=` limits closes none.
- A FLAKY suite goes to its own issue only. The issue "Full verify failed on master" is for a failed suite only: the full run decides pass or fail from the verdicts in the `results.json` of each run, not from the exit status of `e2e/run.sh`, which also fails on a FLAKY suite that no known-flake record excuses.
- `MUXIFY_FULL_RUN_DRY_RUN=1 make full-run` prints each `gh` command that writes and runs none.

## Rules for a suite

- **Each suite proves one entry of `e2e/catalogue.json`,** with a line
  `# e2e: <kind>:<name>` (`// e2e:` in a `.ts`). An entry is what only the
  running app can show: a seam with another program, a journey, a gesture,
  drawing, keyboard focus or a speed limit. A behaviour that Jest can see gets
  a Jest test, not a suite. A new behaviour of an entry extends its suite. A
  new suite raises `checks` in `e2e/budget.json` in the same change, so the
  reviewer sees it. `pnpm lint` runs `e2e/budget.py`, which fails a suite with
  no entry, an entry over its limit, and a count that differs from the budget.
  The suites that came before the catalogue are in the budget's `backlog`, and
  it only goes down.
- **Name the files the suite proves.** A header line `# e2e proves: `src/a.ts` `src/b/*`` (`// e2e proves:` in a `.ts`), next to `# e2e device: ipad`, lists fnmatch globs from the repo root; `*` also matches `/`. List the files whose behaviour the suite asserts, not every file on its screen. `pick-suites.py` picks a suite for a changed file from this line, and `pick-suites.py --check` (CI) fails a suite with no line or a glob that matches no tracked file. See `.claude/skills/verify/features/README.md`.
- **Wait for what you assert, never for a fixed time.** Use
  `agent-device wait <selector>` or `wait_until` from `e2e/wait.sh`. A
  fixed `sleep` (or `wait <ms>` in an `.ad`) is only for proving that something
  does NOT happen, with an `# absence:` comment that says what must stay away.
  `pnpm lint` runs `e2e/check-sleeps.sh`, which fails a new fixed wait. The
  older ones are in `e2e/sleeps-baseline.txt`, and that number only goes down.
- **A press waits for a still screen by itself.** A tap or a key that UIKit
  gets during a transition is lost: the keyboard slides in, a sheet closes, a
  screen pops. The accessibility tree that `wait stable` compares does not
  show that. So in a `.sh` suite, `press`, `longpress`, `gesture`, `type`,
  `fill`, `scroll`, `back` and `swipe` first wait until the app has been
  quiet for 200 ms. The Debug app writes `Documents/muxify-ui-state` when
  the sandbox asks for it (`modules/diagnostics/ios/UiStateWatch.swift`), and
  `e2e/lib/agent-device.sh` reads it. When the screen still moves after
  10 s × `MUXIFY_E2E_TIME_SCALE`, the call goes on, and the suite's log gets
  `sandbox: agent-device <call>: the screen still moved …` with what moved.
  An `.ad` file runs through `run_replay` (`e2e/lib/agent-device.sh`) and does
  not get this wait.
- **Wait for the selector you press.** A menu item is first a cell and only
  later a button: wait for `role=button label="X"` before you press it.
- **Leave a screen with `press 'id="BackButton"'`.** `agent-device back` taps
  the same button through XCTest, which first waits for the app to be idle.
  That wait at times never ends, and `back` fails after 30 s without the tap.
  Keep `back` only where it closes a menu.
- **Press by role and label.** A container can have the label of the button in
  it: "New" is an `[other]` and a `[button]`. `agent-device` shows both only
  when it reads the tree through XCTest, which it does after an error, so a
  bare `label=` passes on most days and then gets AMBIGUOUS_MATCH.
  `e2e/test_replays.py` checks this in the `.ad` files.
- **No deadline under 2 seconds.** A snapshot alone can take 1.5 s.
  `MUXIFY_E2E_TIME_SCALE` multiplies the `wait_until` deadlines and the time a
  suite may take.
- **Leave nothing behind, and expect nothing left.** Dismiss a system alert
  that your suite causes, and let the runner reset the rest. A suite must pass
  alone and in any order.
- **Do not close agent-device in `fail()` or an EXIT trap.** `agent-device
  close` ends the app, and `e2e/sandbox.sh` keeps the picture, the tree and the
  threads of a failure after both. It closes the session itself.
- **The Debug app shows no warning toast.** React Native shows one over the
  bar at the bottom for each warning in development, and it takes the presses
  there. When a suite finds a toast, find the warning in Metro's log and
  remove its cause. Do not close the toast in the suite.
- **Name the simulator.** `e2e/run.sh` sets `MUXIFY_E2E_DEVICE` and
  `AGENT_DEVICE_UDID`. A suite that you run directly needs
  `MUXIFY_E2E_DEVICE`, and passes `--udid "$MUXIFY_E2E_DEVICE"` to
  `run_replay`.
- **tmux only through `e2e/sandbox.sh`.** See AGENTS.md.
