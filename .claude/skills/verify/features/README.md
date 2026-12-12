# Muxify Mobile verification map

This folder maps each user feature of Muxify Mobile to the e2e suites that prove it. It groups the suites by feature. It does not pick them: each suite names the files that it proves in its own header, and `../scripts/pick-suites.py` reads those lines.

## Which suites to run

`../scripts/pick-suites.py` picks the suites whose `e2e proves:` line matches a changed file, the suites that a changed e2e file belongs to, and the smoke suite `ls-round-trip`. The smoke suite runs with every change: it opens Home, a Host Screen and the Terminal Screen, types, and goes back. It also proves the harness files `e2e/run.sh`, `e2e/sandbox.sh` and `e2e/wait.sh`. The full run on `master` (`scripts/full-run.sh`) runs every suite, so it finds a bug between two features.

A suite names what it proves in its header, next to `# e2e device: ipad`:

```
# e2e: gesture:key-row
# e2e proves: `src/components/key-row.tsx` `src/lib/modifier-keys.ts` `modules/key-commands/*`
```

A `jest:` suite (`e2e/<name>.test.ts`) has the same line with `//`. Each value is an fnmatch glob from the repo root, and `*` also matches `/`. List the files whose behaviour the suite asserts, not every file on its screen. Add a new file to the `e2e proves:` line of the suite that asserts its behaviour. A file that no suite proves goes to stderr of `pick-suites.py`, and only the smoke suite runs for it.

## Baseline preconditions

- `.claude/skills/verify/scripts/doctor.sh` exits 0: the Debug app is on the iPhone simulator, Metro on 8081 serves this checkout, the Host CLI is built, and the app's saved Dev Host points at this Mac.
- Every simulator command runs as `scripts/ios-sim run iphone -- <cmd>`.
- Every suite makes its own sandbox through `e2e/sandbox.sh`: a throwaway tmux server, Config, sshd and `muxify` stub. Use no other tmux server.

## Driving conventions

- Drive a feature by running its suite: `scripts/ios-sim run iphone -- bash e2e/run.sh <suite>`. Run a `jest:` suite with `bash e2e/run.sh jest:<name>`, with no simulator and no `scripts/ios-sim`.
- Inside a suite, reach the app only through `agent-device`: `open`, `wait`, `press`, `fill`, `snapshot`. Press by role and label, for example `role=button label="Settings"`, or by id, for example `id="pane-command"`.
- Wait for what the app shows, with `agent-device wait` or `wait_until` from `e2e/wait.sh`. Sleep only before you assert that something did not happen, with an `# absence:` comment.
- Read the Host's side through the sandbox: `tmux` and `muxify` in a suite talk to the sandbox's server.
- Use the terms in `CONTEXT.md` for Topic names, Session names and labels.

## Proof and skip reporting

- The proof of a run is `build/e2e/runs/<run>/`: `summary.txt`, `results.json`, `<suite>.log`, and for a failure `<suite>.failure/` with `screen.png`, `tree.txt`, `app-logs/` and `threads.txt`. Nothing deletes them.
- Report the run id, the suites, and the verdict of each: `PASS`, `FLAKY` or `FAIL`.
- A suite asserts what the user sees in the accessibility tree, and what the Host has after it: tmux state, or Topic records through `muxify`.
- A suite that cannot run because a precondition is missing fails. Write the missing precondition in the feature's `Gotchas`. Do not make the suite weaker.

## Feature entry contract

Each feature file starts with an H1, one paragraph and a `Suites:` line. `Suites:` names suites of `bash e2e/run.sh --list`. Then come exactly four H2s in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with the e2e harness`, `Gotchas`. Run `../scripts/pick-suites.py --check` after you add or rename a suite: it fails when a suite is in no feature file, when a suite has no `e2e proves:` line, and when a glob of that line matches no tracked file.

## Features

- [Home, Hosts and Settings](./home-hosts.md): Home, the Host form, Host Problems, Reconnect on start, Logs, the Host Server link.
- [Host Screen and Go to](./host-screen.md): Go to, Board Sessions, Session Actions, the shown lists, a live Host Screen.
- [Topics](./topics.md): New Topic, Edit Topic, Add a Session, Reopen and Start Fresh, the Card menu, Unread on visit.
- [Terminal Screen](./terminal.md): the Surface, the Header and Title Sheet, the pickers, the Selection, a split, the regressions.
- [Grip, swipes and the Edge Drawer](./gestures.md): Pane Swipes, the Layout Map, the Back Swipe, the Fan, Quick actions.
- [Keyboard and Key Row](./keyboard.md): the Key Row, Keyboard Shortcuts, a hardware keyboard, every tmux version.
- [Chat View](./chat-view.md): the Chat View, the Composer, Approval cards, a Chat Adapter, sub-agents.
- [Browser Tabs and Places](./browser-places.md): Browser Tabs, the Web View, Live Pages, Topic Place and Session Place.
