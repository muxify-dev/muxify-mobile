# The same commands as in the desktop repository: make test while you work, make local-check before the merge. The pnpm
# scripts in package.json run one part of them (pnpm test is only jest), and the e2e suites (e2e/README.md).
#
# make help prints each line that starts with ##, here and in the included files. Write one next to each new command.

.DEFAULT_GOAL := help
.PHONY: help full-run full-run-status local-check tools test test-swift

## make help             this list
help:
	@sed -n 's/^## \{0,1\}//p' $(MAKEFILE_LIST)

## make full-run         the full run of master by hand: every e2e suite and the tailnet test (scripts/full-run.sh)
# Run it as a background task: a run takes more than an hour. It opens the issue "Full verify failed on master" on a
# failed suite, writes the commit status "good-to-ship", and exits with 75 when an agent held port 8081 or a simulator
# until the deadline, or when a run on another computer has the claim.
full-run:
	bash scripts/full-run.sh

## make full-run-status  how old the last full run is, and whether to propose `make full-run` to the human
# Prints the age of the last full run, its commit, the commits of origin/master after it, and passed or failed. It
# ends with a line that says to propose make full-run to the human when the run is more than 24 hours old or missing.
# It informs and always exits 0.
full-run-status:
	@python3 -I scripts/full_run_status.py

## make test             the type check, the lints and every unit test: what CI runs, and the Swift tests on a Mac
# CI's app job runs it on Linux, which cannot compile the Swift tests, so there it leaves them out.
test: $(if $(filter Darwin,$(shell uname)),test-swift)
	pnpm install --frozen-lockfile
	pnpm typecheck
	pnpm test --ci
	pnpm lint
	pnpm test:tools
	python3 scripts/pick-suites.py --check
	bash scripts/sync-protocol-fixtures.sh --check
	bash scripts/sync-pane-core.sh --check

# The rules of the native modules that need no UIKit, so no simulator.
test-swift:
	bash scripts/test-keyboard-latch.sh
	bash scripts/test-held-keys.sh
	bash scripts/test-chat-list.sh

## make local-check      make test and the iOS build of a pull request, posted to GitHub as the status local/ios
# make test, and what CI's ios job runs on master. It posts the result as the status local/ios of HEAD (scripts/local_check.py), so
# commit, rebase and push first. BEHIND=1 checks a branch that is behind master, when you judged that the newer commits
# cannot change the result.
local-check: tools
	python3 -I scripts/local_check.py $(if $(BEHIND),--behind )local/ios -- sh -c '$(MAKE) test && bash scripts/check-ios-build.sh'

## make tools            installs CocoaPods with Homebrew when this Mac has none; local-check and install-ios run it
tools:
	@command -v pod >/dev/null || brew install cocoapods

# ios/ is not in git: a fresh clone makes it with expo prebuild, as the ios job of CI does. pod install builds the
# tailnet module, which needs Go, and the voice typing module, which needs Rust.
IOS_WORKSPACE := ios/muxify.xcworkspace
IOS_SCHEME    := muxify
IOS_PREPARE   := pnpm install --frozen-lockfile && { [ -d ios ] || pnpm exec expo prebuild -p ios --no-install; } && cd ios && pod install
include scripts/ios-install.mk
include scripts/ios-testflight.mk
install-ios testflight: tools
