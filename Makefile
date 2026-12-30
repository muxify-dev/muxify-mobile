# The same commands as in the desktop repository: make test while you work, make local-check before the merge. The pnpm
# scripts in package.json run one part of them (pnpm test is only jest), and the e2e suites (e2e/README.md).
#
#   make test             the type check, the lints and every unit test: what CI runs, and the Swift tests on a Mac
#   make full-run         the full run of master by hand: every e2e suite and the tailnet test (scripts/full-run.sh)
#   make full-run-status  how old the last full run is, and whether to propose `make full-run` to the human
#   make tools            installs CocoaPods with Homebrew when this Mac has none; local-check and install-ios run it
#   make local-check      make test and the iOS build of a pull request, posted to GitHub as the status local/ios
#   make install-ios      a Release build on your iPhone or iPad: it lists the paired devices and asks
#                         (DEVICE=<id, name or all>, CONFIG=Debug, LAUNCH=0, TEAM=<team id>; scripts/ios-install)
#   make testflight       the next version of the app to App Store Connect and TestFlight (UPLOAD=0 builds only;
#                         scripts/ios-testflight)
#   make testflight-cut   closes that version, so that the next upload gets the next one (NEXT=<x.y.z> chooses it)

.PHONY: full-run full-run-status local-check tools test test-swift

# Run it as a background task: a run takes more than an hour. It opens the issue "Full verify failed on master" on a
# failed suite, and exits with 75 when an agent held port 8081 or a simulator until the deadline.
full-run:
	bash scripts/full-run.sh

# Prints the age of the last full run, its commit, the commits of origin/master after it, and passed or failed. It
# ends with a line that says to propose make full-run to the human when the run is more than 24 hours old or missing.
# It informs and always exits 0.
full-run-status:
	@python3 -I scripts/full_run_status.py

# CI's app job runs it on Linux, which cannot compile the Swift tests, so there it leaves them out.
test: $(if $(filter Darwin,$(shell uname)),test-swift)
	pnpm install --frozen-lockfile
	pnpm typecheck
	pnpm test --ci
	pnpm lint
	pnpm test:tools
	python3 .claude/skills/verify/scripts/pick-suites.py --check
	bash scripts/sync-protocol-fixtures.sh --check
	bash scripts/sync-pane-core.sh --check

# The rules of the native modules that need no UIKit, so no simulator.
test-swift:
	bash scripts/test-keyboard-latch.sh
	bash scripts/test-held-keys.sh
	bash scripts/test-chat-list.sh

# make test, and what CI's ios job runs on master. It posts the result as the status local/ios of HEAD (scripts/local_check.py), so
# commit, rebase and push first.
local-check: tools
	python3 -I scripts/local_check.py local/ios -- sh -c '$(MAKE) test && bash scripts/check-ios-build.sh'

tools:
	@command -v pod >/dev/null || brew install cocoapods

# ios/ is not in git: a fresh clone makes it with expo prebuild, as the ios job of CI does. pod install builds the
# tailnet module, which needs Go.
IOS_WORKSPACE := ios/muxify.xcworkspace
IOS_SCHEME    := muxify
IOS_PREPARE   := pnpm install --frozen-lockfile && { [ -d ios ] || pnpm exec expo prebuild -p ios --no-install; } && cd ios && pod install
include scripts/ios-install.mk
include scripts/ios-testflight.mk
install-ios testflight: tools
