# Expo HAS CHANGED

Read the exact versioned docs at https://docs.expo.dev/versions/v58.0.0/ before writing any code.

## tmux in tests and verification

The default tmux server (socket `${TMUX_TMPDIR:-/tmp}/tmux-<uid>/default`) and any server the user started with `-L` or `-S` are the user's live work. Every test, script, probe and Muxify copy you start talks to a **throwaway server** only. `e2e/sandbox.sh` does this for you: run every e2e suite and every one-off tmux probe through it. If you must start tmux some other way:

- Give each run its own directory. Set `TMUX_TMPDIR` to it, and remove `TMUX` and `TMUX_PANE` from the environment of every process you start. tmux uses the socket in `$TMUX` before `TMUX_TMPDIR`, so a leftover `TMUX` sends the command to the user's server.
- Before you run `kill-server`, `kill-session`, `kill-window` or any other destructive step, run `tmux display -p '#{socket_path}'` with the same environment. Continue only when the path is inside your run directory.
- When you finish, stop your own processes by PID and run `kill-server` on your throwaway server only.

Never kill or change Sessions on the user's default server, and never stop or restart the user's `/Applications/Muxify.app`. If a check needs the real server, stop and ask the user.

## Install on a device

`make install-ios DEVICE=<id or name>` builds Release and installs it on a paired iPhone or iPad, then opens the app. Without `DEVICE` it prints the devices and fails. `make` exits 2 for every failure, so read the code of `scripts/ios-install` in its last line, `make: *** [install-ios] Error <code>`: 2 a choice is needed (the message says which), 3 the device is locked or out of reach (ask the human to unlock it), 4 the install or launch failed. `scripts/ios-install --list --json` lists the devices.

## Feature toggles

A toggle of unfinished work is a field of `Settings` in `src/settings/settings.ts`, off by default, with a row in Settings. To turn one on, open the app's Settings and set its switch. The toggles now: `tmuxKeyBindings`, "tmux key bindings" under Windows & Panes.

## Upload to TestFlight

`make testflight` uploads the next version of the app to App Store Connect. After a landing that changes the app, the agent runs `make testflight LANDING=<PR>` right away and asks nothing: the PR tells the risks under "What we release" (the `land-on-main` skill). Do this when App Store Connect has a record of the app, and leave it out before that. Any other upload needs the human's yes for that commit. When it is not `good-to-ship`, `make testflight` first shows its risks (`python3 -I scripts/release_risks.py`: the full run, the CI, what landed since, open bugs) and asks: show that report to the human, and run `RISKS=seen make testflight` after their yes. `make testflight-cut` closes that version. Only the human runs the cut. Exit status 4 for `muxify.app` means that `ios/` is older than the version lines in `app.json`: delete `ios/` and run it again, and `expo prebuild` makes it new.

On a computer with `IOS_TESTFLIGHT_UPLOAD=asc` in its environment, the upload needs no account in Xcode: an Apple Distribution certificate, an App Store profile for each app ID and the `asc` command do the work. The top of `scripts/ios-testflight` explains both ways.

## Shared scripts

`scripts/ios-install`, `scripts/ios-testflight`, their `.mk` files, `scripts/local_check.py` and `scripts/shared-scripts` are the originals. Other repositories have copies, which `scripts/shared-scripts check` compares with `master` here and `scripts/shared-scripts update` renews. `update` also adds each shared file that a repository lacks. With file names, both look only at those files, as Muxify does for `local_check.py`. `scripts/good_to_ship.py`, `scripts/release_risks.py`, the `scripts/ship_parts.py` that both need, and the skills `green-main` and `land-on-main` in `.agents/skills` are originals too, but a repository gets those only when it names them. So keep each one free of anything about Muxify, working in a repository with one app and in one with several (`scripts/ship_parts.py` explains the parts), and add a line to its test when you change it.

## Prove a change in the app

`docs/verify.md` says which e2e suites prove a change, how to run one on the simulator, and how to read a failure. Read it after you change app behaviour, and when a suite fails.

## Build and land

Build a feature on one branch, and land it once with the `land-on-main` skill: one PR for the feature, not one for each part. After each part, run `make test` (the type check, the lints and the unit tests) and the suites that can see the part, then push.

`scripts/pick-checks` prints the checks that the landing needs. One of them is `make local-check`: it runs `make test`, builds the iOS app from a fresh checkout, and posts the result to the PR as the status `local/ios`. GitHub does not build the iOS app of a PR, so the status stays pending until you do this, and each new commit needs a new run. Merge when the last commit has it as success, or has a known failure that the `land-on-main` skill lets you name. Never post the status by hand.

## The full run

`make full-run` (`scripts/full-run.sh`) runs every suite on `master`, on the iPhone and the iPad. It opens the GitHub issue "Full verify failed on master" when a suite fails, and closes it when it passes. When that issue is open, read it before you start work. A FLAKY suite never fails the full run: it gets one issue of its own, `Flaky: <suite>`, with the label `flaky`. Pick one up and fix the flake (`e2e/README.md`, "Flaky issues").

The full run shows its result on the commit as the status `good-to-ship`: only the full run or a person sets that status. When the human tells you to set it or to take it away for a commit, use `python3 -I scripts/good_to_ship.py mark` or `unmark` with their reason. It informs a release and blocks none: the human decides what to release, also a commit with no full run, and a landing goes to TestFlight without it. `python3 -I scripts/good_to_ship.py last-good` names the newest commit that has it. When you prepare a release of another commit, say so, and say what has no full run. The human starts a full run by hand, or asks for the `green-main` skill, which also repairs what is red.

At the end of a feature, run `make full-run-status`. When it says to propose `/green-main` (the last full run is more than 1 day old, or there is none), propose it to the human. It does the full run and repairs what is red, and only the human can start it.

## Agent skills

### Issue tracker

Issues and specs live as markdown files under `.scratch/<feature-slug>/`. See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context — `CONTEXT.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
