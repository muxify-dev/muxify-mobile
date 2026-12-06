# Muxify Mobile verification map

This folder maps each user feature of Muxify Mobile to the e2e suites that prove it and to the source files that those suites guard. Use it to go from changed files to the suites to run. `../scripts/pick-suites.py` reads it for you.

Suites: `harness`
Guards: `e2e/run.sh` `e2e/sandbox.sh` `e2e/wait.sh` `e2e/lib/*` `e2e/check-sleeps.sh` `e2e/seed-dev-host.sh`

The two lines above are for the harness itself. A change to `e2e/sandbox.sh` or `e2e/wait.sh` touches every suite: run two short suites of different features. The full run on `master` (`scripts/full-run.sh`) runs the rest. A change to `e2e/lib/` touches the Chat View suites.

## Baseline preconditions

- `.claude/skills/verify/scripts/doctor.sh` exits 0: the Debug app is on the iPhone simulator, Metro on 8081 serves this checkout, the Host CLI is built, and the app's saved Dev Host points at this Mac.
- Every simulator command runs as `ios-sim run iphone -- <cmd>`.
- Every suite makes its own sandbox through `e2e/sandbox.sh`: a throwaway tmux server, Config, sshd and `muxify` stub. Use no other tmux server.

## Driving conventions

- Drive a feature by running its suite: `ios-sim run iphone -- bash e2e/run.sh <suite>`. Run a `jest:` suite with its `pnpm e2e:` script, with no simulator.
- Inside a suite, reach the app only through `agent-device`: `open`, `wait`, `press`, `fill`, `snapshot`. Press by role and label, for example `role=button label="Settings"`, or by id, for example `id="pane-command"`.
- Wait for what the app shows, with `agent-device wait` or `wait_until` from `e2e/wait.sh`. Sleep only before you assert that something did not happen, with an `# absence:` comment.
- Read the Host's side through the sandbox: `tmux` and `muxify` in a suite talk to the sandbox's server.
- Use the terms in `CONTEXT.md` for Topic names, Session names and labels.

## Proof and skip reporting

- The proof of a run is `build/e2e/runs/<run>/`: `summary.txt`, `results.json`, `<suite>.log`, and for a failure `<suite>.failure/` with `screen.png`, `tree.txt` and `app-logs/`. Nothing deletes them.
- Report the run id, the suites, and the verdict of each: `PASS`, `FLAKY` or `FAIL`.
- A suite asserts what the user sees in the accessibility tree, and what the Host has after it: tmux state, or Topic records through `muxify`.
- A suite that cannot run because a precondition is missing fails. Write the missing precondition in the feature's `Gotchas`. Do not make the suite weaker.

## Feature entry contract

Each feature file starts with an H1, one paragraph, a `Suites:` line and a `Guards:` line. `Suites:` names suites of `bash e2e/run.sh --list`. `Guards:` lists fnmatch globs from the repo root; `*` also matches `/`. A file can match more than one feature. Then come exactly four H2s in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with the e2e harness`, `Gotchas`. Run `../scripts/pick-suites.py --check` after you add or rename a suite: it fails when a suite is in no feature file.

## Features

- [Home, Hosts and Settings](./home-hosts.md): Home, the Host form, Host Problems, Reconnect on start, Logs, the Host Server link.
- [Host Screen and Go to](./host-screen.md): Go to, Board Sessions, Session Actions, the shown lists, a live Host Screen.
- [Topics](./topics.md): New Topic, Edit Topic, Add a Session, Reopen and Start Fresh, the Card menu, Unread on visit.
- [Terminal Screen](./terminal.md): the Surface, the Header and Title Sheet, the pickers, the Selection, a split, the regressions.
- [Grip, swipes and the Edge Drawer](./gestures.md): Pane Swipes, the Layout Map, the Back Swipe, the Fan, Quick actions.
- [Keyboard and Key Row](./keyboard.md): the Key Row, Keyboard Shortcuts, a hardware keyboard, every tmux version.
- [Chat View](./chat-view.md): the Chat View, the Composer, Approval cards, a Chat Adapter, sub-agents.
- [Browser Tabs and Places](./browser-places.md): Browser Tabs, the Web View, Live Pages, Topic Place and Session Place.
