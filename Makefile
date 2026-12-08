# Only the full run of master is a make target here. The pnpm scripts in package.json stay the task runner for
# everything else (build, test, lint, e2e), and `make` is not needed for them.
#
#   make full-run         the full run of master by hand: every e2e suite and the tailnet test (scripts/full-run.sh)
#   make full-run-status  how old the last full run is, and whether to propose `make full-run` to the human

.PHONY: full-run full-run-status

# Run it as a background task: a run takes more than an hour. It opens the issue "Full verify failed on master" on a
# failed suite, and exits with 75 when an agent held port 8081 or a simulator until the deadline.
full-run:
	bash scripts/full-run.sh

# Prints the age of the last full run, its commit, the commits of origin/master after it, and passed or failed. It
# ends with a line that says to propose make full-run to the human when the run is more than 24 hours old or missing.
# It informs and always exits 0.
full-run-status:
	@python3 -I scripts/full_run_status.py
