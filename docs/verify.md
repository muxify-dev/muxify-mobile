# Verify Muxify Mobile

Muxify Mobile is an Expo app for iOS. The suites in `e2e/` drive its Debug build on one shared iOS simulator with `agent-device`. Each suite runs against a throwaway Host that `e2e/sandbox.sh` makes on this Mac: its own tmux server, Config, sshd and Host CLI stub. `e2e/run.sh` runs the suites one at a time and gives each a verdict. This document tells you which suites to run, and when. `e2e/README.md` is the source of truth for the harness. Read it before you add or change a suite. Use the harness for every proof, and write no harness of your own.

The terms in this document are from `CONTEXT.md`: Host, Home, Topic, Session, Window, Pane, Terminal Screen, Key Row, Chat View.

## The loop

A run of every suite takes more than an hour and holds the simulator that all agents share. Run the suites of your change while you edit, and again when the branch lands. A full run of every suite runs on `master`, not on your branch: `make full-run` (`scripts/full-run.sh`), which the human starts by hand. At the end of a feature, run `make full-run-status`; when it says to, propose `/green-main` to the human: it does the full run and repairs what is red.

1. Run every simulator command as `scripts/ios-sim run iphone -- <cmd>`. When your own instructions name a tool that reserves a simulator and sets `SIMULATOR_UDID`, use that tool in place of `scripts/ios-sim` in every command here. `scripts/ios-sim` waits until no other agent holds the simulator, then holds it for you. A command that takes more than 10 minutes goes to your agent tool's background task, never to `nohup` or `&`: the lease follows your agent process. When you finish with the simulator, run `scripts/ios-sim release iphone`.
2. Test without the simulator first. Run `pnpm exec jest --findRelatedTests <changed src files>` and `pnpm exec tsc --noEmit`. When `pick-suites.py` names a `jest:` suite, run it with `bash e2e/run.sh jest:<name>`, for example `bash e2e/run.sh jest:control-mode`. Do not use `scripts/ios-sim` and do not run `pnpm e2e:<name>` for it: the runner gives the suite its own throwaway tmux folder, which a tmux suite needs, and it keeps the verdict and the evidence. A run of only `jest:` suites uses no simulator.
3. Pick the suites. Run `scripts/pick-suites.py`. It reads the changed files against `master` and prints, for each file, the suites whose `e2e proves:` line matches it, then the smoke suite, which runs with every change. Run the suites that it names. Some suites it marks `changed suite`: your branch changed the suite itself, its own `.sh`, `.swift` or `.ts` file or a file in `e2e/<suite>/`. It prints a `repeat` line for them. A single pass does not prove a changed suite, so run those with `--repeat 5` and `MUXIFY_E2E_TIME_SCALE=2`, in the command of that line. When it prints `no suite proves <path>` on stderr, grep `e2e/*.sh` for the file's terms, run the suite that asserts its behaviour, and add the path to that suite's `e2e proves:` line.
4. While you edit, run only those suites: `scripts/ios-sim run iphone -- bash e2e/run.sh <suite>`. A suite with `# e2e device: ipad` in its header runs on the iPad: `scripts/ios-sim run ipad -- bash e2e/run.sh <suite>`, and `pick-suites.py` prints that command. A run of named suites tries each suite one time. `--repeat N` runs each named suite N times, with a log for each run and a tally at the end.
5. When a suite fails, read its evidence in `build/e2e/runs/<run>/` before you change code: `<suite>.log`, and in `<suite>.failure/` the `screen.png`, the accessibility tree `tree.txt`, `app-logs/`, and `threads.txt`, the stack of each app thread at the failure. Find the cause, change the code, then run `scripts/ios-sim run iphone -- bash e2e/run.sh --failed`. It runs only the suites that did not pass in the newest run. Do not run a suite again when it passed.
6. Treat a FLAKY verdict as a bug: it fails the run unless a known-flake record at the suite excuses it. A FLAKY suite failed, then passed on a second try, so it depends on timing or on state that another suite left. Find the cause, or, when you cannot fix it now, write its record (`e2e/README.md`, "Verdicts"). A fix is proven when the suite passes 10 runs in a row, also with `MUXIFY_E2E_TIME_SCALE=2` (`e2e/README.md`, "Verdicts").
7. A landing runs the checks that `scripts/pick-checks` prints: `make local-check`, the suites of step 3, and each `changed suite` 5 times, under load: `scripts/ios-sim run iphone -- env MUXIFY_E2E_TIME_SCALE=2 bash e2e/run.sh --repeat 5 <suite>`. Run the suites as a background task. Every run of the 5 must pass: one FAIL or FLAKY run fails the proof. A suite that you did not change runs one time, with the other suites. Do not run every suite. `make local-check` posts the iOS build of the commit as the status `local/ios` that the PR waits for, so push first.
8. When that run fails, go back to step 5 with `--failed`.
9. `make full-run` (`scripts/full-run.sh`) runs every suite, each on its own simulator, and the tailnet live test on the newest `master`, in a worktree of its own, one run at a time. It opens the GitHub issue "Full verify failed on master" on a failed suite and closes it on a pass. A FLAKY suite goes to its own issue only, `Flaky: <suite>` (`e2e/README.md`, "Flaky issues"). `MUXIFY_FULL_RUN_DRY_RUN=1` prints each `gh` command that writes and runs none. It updates itself from `origin/master`, and waits for port 8081 and for each simulator while an agent is at work; when none is free in time, it exits with 75 and there is no full run. `make full-run-status` says how old the last full run is. The full run informs a release and blocks none: when that issue is open, tell the human before they release. Before you start work, read that issue when it is open: a suite in it can fail on your branch for no reason of yours.

## Full run

`make full-run`: step 9 of the loop. It reports itself: it claims the newest commit of `master`, and when it ends it writes the commit status `good-to-ship` and the issue. Run it as a background task. It takes more than an hour, and it waits up to 3.5 hours for each simulator that an agent holds. `python3 -I scripts/good_to_ship.py last-good` names the newest commit that passed.

## Lands alone

`src/storage/device-store.ts`, and every change that makes the phone read or write its saved records in another way, such as in `src/storage/records.ts`: a phone that wrote them in the new way cannot go back. A new optional field that an older app ignores is not one. Before it lands, every suite runs on its branch, on the iPhone and the iPad: `make full-run` tests only `master`. The protocol of the Host Server belongs to the desktop repository, and lands alone there.

## Merge

"Rebase and merge": `gh pr merge --rebase --match-head-commit <sha>`, so that only the commit that was checked can merge. Each commit of the branch stays on `master`, so each one is a change that works.

## Launch

The harness launches nothing that you must keep alive. Before each suite, `e2e/run.sh` closes every agent-device session on the simulator, dismisses a system alert and stops the app. Each suite then opens the app with `agent-device open dev.muxify.app` and waits for a label that it asserts. `e2e/sandbox.sh` removes the sandbox when the suite ends, also when it fails.

Three things must be ready before a run. `scripts/doctor.sh` checks each one:

- **The Debug app is on the simulator.** A change in JavaScript needs no new build: the Debug app loads its JavaScript from Metro, and each suite starts the app again. A native change needs a new build: `modules/`, `patches/`, `app.json`, or a dependency in `package.json`. Build and install it with `scripts/ios-sim run iphone -- bash scripts/build-app.sh`. The script records the build, and `e2e/run.sh` does not start when the app on the simulator is not a build of this checkout's native code (`e2e/native_build.py`). The daily full run builds it again by itself. Read the Expo docs for v58 first (AGENTS.md).
- **A Metro serves this checkout.** Start it in its own tmux pane with `bash scripts/metro.sh`. It takes the first free port from 8081, so each checkout has its own, and the suites point the app on their simulator at it. Do not stop a Metro of another checkout.
- **The Host CLI is built.** The sandbox uses `../muxify-shell/build/host-cli/muxify-darwin-<arch>`, or `MUXIFY_HOST_CLI_DIR`. Build it with `(cd ../muxify-shell && git pull && make host-cli)`. The sandbox refuses a build older than the desktop commit that `src/ssh/__fixtures__/host-server.commit` pins (`e2e/host_cli.py`), and the doctor says so.

The app's saved Dev Host must point at this Mac. When the doctor says it does not, run `scripts/ios-sim run iphone -- bash e2e/seed-dev-host.sh`.

## Doctor

Run `scripts/doctor.sh` first, and again whenever a run looks wrong. It is read-only: it boots no simulator and starts no process. It checks `TMUX` and `TMUX_PANE`, `scripts/ios-sim`, the `agent-device` version that `package.json` pins (`e2e/lib/agent-device-path.sh` says why; run it by hand as `pnpm exec agent-device`), the Host CLI, the Metro of this checkout, and that no other `e2e/run.sh` of this checkout runs. When the iPhone simulator is booted, it also checks the Debug app and the saved Dev Host. It shows the newest run and the suites that did not pass in it. Exit 1 means do not start a run yet.

## Drive

Each feature file in `docs/verify/` names its suites and how a suite drives the feature. Each suite names the files that it proves in an `# e2e proves:` header line (`docs/verify/README.md`). Start from `docs/verify/README.md`. In a new suite, follow "Rules for a suite" in `e2e/README.md`: name its entry of `e2e/catalogue.json`, run through `e2e/sandbox.sh`, wait with `agent-device wait` or `wait_until` from `e2e/wait.sh`, and press by role and label. `bash e2e/run.sh --list` gives the suite names.

## Evidence

- A run keeps its proof in `build/e2e/runs/<run>/`: `summary.txt`, `results.json`, `<suite>.log`, and for a failure `<suite>.failure/` with `screen.png`, `tree.txt`, `app-logs/` and `threads.txt`. A second try writes `<suite>.rerun.log` and `<suite>.rerun.failure/`. Nothing deletes these.
- The first output line names the run: `run <run>: N suite(s), evidence in build/e2e/runs/<run>`. Each next line is `<verdict> <suite> <seconds>s`.
- In your report, give the run id, the suites, the verdict of each, and the evidence path.
- A suite proves what the user sees, through the accessibility tree, and what the Host has after it: the tmux state or the Topic records, asked through the sandbox's CLI.

## Cleanup

`e2e/sandbox.sh` stops the sandbox's tmux server and sshd, removes its folder, and puts back the app's records, settings and the simulator's keyboard setting. `e2e/run.sh` stops the tmux servers that a suite left in its own folder. Cleanup keeps `build/e2e/runs/`. When you finish with the simulator, run `scripts/ios-sim release iphone`.

When you start a process outside the harness, stop it by its PID. Before any `kill-server` or other destructive tmux step, run `tmux display -p '#{socket_path}'` in the same environment, and continue only when the path is inside your run folder. The user's default tmux server and `/Applications/Muxify.app` are the user's live work: leave them as they are. Take the simulator only through `scripts/ios-sim`: never stop another agent's process and never change the `/tmp/ios-sim-*` files.

## Helpers

- `scripts/pick-suites.py [PATH ...]` prints the suites that prove the changed files, or the paths you give, the smoke suite, a `repeat` line for the suites that the branch changed, and the Jest command for the changed `src/` files.
- `scripts/pick-suites.py --check` fails when a suite of `bash e2e/run.sh --list` is in no feature file, has no `e2e proves:` line, or has a glob that matches no tracked file. Run it after you add or rename a suite or a source file, and add the suite to its feature file.
- `scripts/doctor.sh` is the read-only readiness check.

Keep the map true to the app: a change of a feature also changes its feature file.
