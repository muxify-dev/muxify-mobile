# Test strategy

The rules for both apps are in the desktop repo's
[`docs/test-strategy.md`](https://github.com/muxify-dev/muxify/blob/master/docs/test-strategy.md#rules-for-both-apps),
"Rules for both apps". The local copy is
`../muxify-shell/docs/test-strategy.md`, the checkout that the e2e sandbox
builds the Host CLI from. Read those rules first. Change a shared rule there,
not here. This document adds only what is particular to the phone.

## The layers

From the cheapest to the most expensive.

| Layer | What runs it | It catches |
|---|---|---|
| Lints | `pnpm lint`, `pnpm typecheck` | A broken rule of the test system itself: sleeps, the catalogue budget, flake and escape records, the clock |
| Unit tests | `pnpm test` (jest), `pnpm test:keyboard-latch`, `pnpm test:held-keys`, `pnpm test:chat-list`, `pnpm test:tailnet`, `pnpm test:tools` | A wrong result of one rule or function, in TypeScript, Swift, Go or the harness's Python |
| Contract tests | `e2e/host-server.test.ts`, `scripts/sync-protocol-fixtures.sh --check` | A phone that does not speak the Host's protocol as the pinned desktop commit does |
| e2e suites | `e2e/run.sh` (`e2e/README.md`) | A wrong behaviour that only the running app shows, on the iOS simulator, against a throwaway Host |

## When each layer runs

| When | What runs | Does it block? |
|---|---|---|
| While you edit | `make test`: the lints and the unit tests, without `pnpm test:tailnet`, which needs the network | No |
| Each push and PR, in CI (`.github/workflows/ci.yml`) | `make test` on Linux, so without the Swift tests: the lints, the unit tests, the contract fixtures check and the `pick-suites.py` check | Yes |
| Each PR, on a Mac | `make local-check`: `make test`, and the iOS build from a fresh checkout (`scripts/check-ios-build.sh`). It posts the result as the commit status `local/ios`, which CI leaves pending until then. For a PR from a fork, or with the label `macos-ci`, a GitHub macOS runner does the build. [Why](https://github.com/muxify-dev/muxify/blob/master/docs/test-strategy.md#why-a-mac-runs-the-macos-tests-of-a-pr) | Yes |
| Each push to `master`, in CI | The Swift tests and the same iOS build on a GitHub macOS runner | No |
| In a landing | What `scripts/pick-checks` prints: the local check, the suites that `pick-suites.py` names, the proving suites and the smoke suite. A changed suite runs 5 times, `--repeat 5` ([`docs/verify.md`](verify.md)) | Yes, by the `land-on-main` skill |
| By hand, on `master` | `make full-run`: every suite on the iPhone and the iPad. It writes the commit status `good-to-ship` | No: it informs a release, and the human decides |

## Flakes on the phone

- **A fix is proven by 10 runs in a row.** `bash e2e/run.sh --repeat 10
  <suite>`, and again with `MUXIFY_E2E_TIME_SCALE=2`. Give the counts before
  and after in the PR.
- **The usual causes of a flake here:**
  - The simulator's own signals. For example, its GameController always
    reports a keyboard, which ADR 0065 fixes with a test seam.
  - `agent-device`'s view of the screen. When its accessibility snapshot
    fails once, it uses XCTest, which leaves out list rows and the edit menu.
  - The simulator's pasteboard, which syncs with the Mac's.
  - The load of the Mac.
- **A test seam on the phone** is a Debug-only value that `e2e/sandbox.sh`
  writes into the app's Documents, and that the app reads at the one place
  where the dependency enters. The suites that test that dependency keep the
  real one, by their catalogue kind. [ADR 0066](adr/0066-one-set-of-rules-for-every-e2e-seam.md)
  has the rules for every seam and a table of the seams. Read it before you
  add a seam, and add the new seam to its table.
