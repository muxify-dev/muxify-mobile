"""Tests of e2e/failure_cause.py: python3 -I -m unittest discover -s e2e -p 'test_*.py'"""

import pathlib
import subprocess
import sys
import tempfile
import unittest

from failure_cause import environment_cause, tool_cause

HERE = pathlib.Path(__file__).resolve().parent


def log(*lines):
    return ''.join('[%3ds] %s\n' % (i, line) for i, line in enumerate(lines))


# Lines of the logs of the runs 20261206T000327Z (chat-view-keys, chat-approvals.rerun) and 20261209T120824Z (chat-view).
RUNNER_CRASH = ('Building the runner with the chat-view-keys test\n'
                'Testing failed:\n'
                '\tAgentDeviceRunnerUITests-Runner encountered an error (Test crashed with signal kill before'
                ' establishing connection.)\n'
                'FAIL: see the lines above\n')
CLEAR_FAILED = ('== 5  Plans\n'
                'Error (TEXT_INPUT_CLEAR_NOT_OBSERVED): The runner could not clear the field before typing, so it typed'
                ' nothing.\n'
                'FAIL: could not type the change\n')


class ToolCauseTest(unittest.TestCase):
    def test_only_a_missing_link_fault_acknowledgement_is_a_tool_failure(self):
        self.assertIn('Link Fault', tool_cause(log('FAIL: no sandbox Link Fault acknowledgement: link fault: connection.drops on')))
        self.assertIsNone(tool_cause(log('FAIL: the link stayed open')))

    def test_a_crashed_runner(self):
        self.assertIn('runner crashed', tool_cause(RUNNER_CRASH))

    def test_a_field_the_runner_could_not_clear(self):
        self.assertIn('could not clear', tool_cause(log(*CLEAR_FAILED.splitlines())))

    def test_a_daemon_that_did_not_answer(self):
        self.assertIn('did not answer', tool_cause(log('Error (COMMAND_FAILED): Daemon request timed out',
                                                       'FAIL: the Terminal does not show gamma')))

    def test_a_hardware_key_that_never_got_to_the_app(self):
        lost = ('  4 active-pane-0: the app got none of the hardware keys that XCUITest pressed since the last step'
                ' (active Pane: wanted [0], found [1])')
        self.assertIn('lost a hardware key', tool_cause(log(lost, 'FAIL: see the lines above')))

    def test_errors_of_the_suites_own_selectors_and_waits_are_no_tool_cause(self):
        for line in ('Error (AMBIGUOUS_MATCH): Selector matched 3 distinct actionable elements: label="Cancel"',
                     'Error (COMMAND_FAILED): wait timed out for selector: label="Host Dev Host"',
                     'Error (COMMAND_FAILED): wait timed out for selector: label="Sessions". Current surface: Toolbar,'
                     ' Back, Session, Open Terminal chooser.',
                     'Error (TEXT_ENTRY_MISMATCH): text entry read-back did not match the requested text'):
            with self.subTest(line=line):
                self.assertIsNone(tool_cause(log(line, 'FAIL: no Topic Ship on the Host Screen')))

    def test_an_environment_cause_wins(self):
        self.assertIsNone(tool_cause(RUNNER_CRASH + 'Error (DEVICE_IN_USE): Device is already in use.\n'))

    def test_a_tool_cause_is_no_environment_cause(self):
        self.assertIsNone(environment_cause(RUNNER_CRASH))

    def test_the_command_line(self):
        with tempfile.NamedTemporaryFile('w', suffix='.log') as file:
            file.write(RUNNER_CRASH)
            file.flush()
            found = subprocess.run([sys.executable, '-I', str(HERE/'failure_cause.py'), 'tool', file.name],
                                   capture_output=True, text=True)
            self.assertEqual((found.returncode, found.stdout.startswith('the agent-device runner crashed')), (0, True))
            found = subprocess.run([sys.executable, '-I', str(HERE/'failure_cause.py'), 'env', file.name],
                                   capture_output=True, text=True)
            self.assertEqual((found.returncode, found.stdout), (1, ''))


class EnvironmentCauseTest(unittest.TestCase):
    def test_keyboard_state_in_the_fail_line(self):
        for line in ('FAIL: the Key Row was mounted while a physical keyboard was in use or unknown',
                     'FAIL: the keyboard is up before anything asked for it',
                     'FAIL: no Keyboard button in the Key Row',
                     'FAIL: the Keyboard button did not move the keyboard (still up=yes)'):
            with self.subTest(line=line):
                self.assertIn('keyboard', environment_cause(log('sandbox: /tmp/x', 'ok: step 1', line)))

    def test_keyboard_words_outside_the_fail_line_are_no_cause(self):
        self.assertIsNone(environment_cause(log('note: no Keyboard button in the Key Row yet',
                                                'FAIL: the Terminal Screen shows no prompt')))

    def test_the_last_fail_line_decides(self):
        self.assertIsNone(environment_cause(log('FAIL: no Keyboard button in the Key Row',
                                                'FAIL: the Terminal Screen shows no prompt')))

    def test_a_busy_simulator(self):
        self.assertIn('holds the simulator', environment_cause(log(
            'Error (DEVICE_IN_USE): Device is already in use by session "cwd:ae83f04abb1ae4cd:ios".',
            'FAIL: Ship did not open in the Chat View')))

    def test_a_stale_host_cli(self):
        self.assertIn('Host CLI', environment_cause(
            "host_cli: muxify-linux-aarch64 is not a build of 'muxify 10018511 1796120189': build every part"
            ' again with (cd ../muxify && git pull && make host-cli)\n'))

    def test_every_host_cli_refusal(self):
        # e2e/sandbox.sh stops at once on each problem that e2e/host_cli.py finds, so a second try fails the same way.
        for line in ("host_cli: the Host CLI 'muxify 2bbd1489 1797292583' is older than 'muxify bcdb381 1797472254'"
                     ' on cli-latest: the app would install that one on each Connection',
                     'host_cli: no Host CLI at /x/build/host-cli/muxify-darwin-arm64: build it with (cd ../muxify-shell'
                     ' && make host-cli), or set MUXIFY_HOST_CLI_DIR'):
            with self.subTest(line=line):
                self.assertIn('Host CLI', environment_cause(log(line, 'FAIL: no Dev Host on Home')))

    def test_a_full_disk(self):
        for line in ("Error (UNKNOWN): ENOSPC: no space left on device, open '/x/.agent-device/test-artifacts/a/result.txt'",
                     'cp: /tmp/muxify-e2e.x/t.jsonl: No space left on device'):
            with self.subTest(line=line):
                self.assertIn('disk is full', environment_cause(log('sandbox: /tmp/x', line)))

    def test_a_failed_check_is_no_cause(self):
        self.assertIsNone(environment_cause(log('ok: the card', "FAIL: the card stayed 2 s after its answer")))
        self.assertIsNone(environment_cause(''))

    def test_the_command_line(self):
        with tempfile.NamedTemporaryFile('w', suffix='.log') as file:
            file.write(log('FAIL: no Keyboard button in the Key Row'))
            file.flush()
            found = subprocess.run([sys.executable, '-I', str(HERE/'failure_cause.py'), 'env', file.name],
                                   capture_output=True, text=True)
            self.assertEqual((found.returncode, found.stdout.startswith('the keyboard state')), (0, True))
            file.seek(0)
            file.write(log('FAIL: the card stayed'))
            file.truncate()
            file.flush()
            found = subprocess.run([sys.executable, '-I', str(HERE/'failure_cause.py'), 'env', file.name],
                                   capture_output=True, text=True)
            self.assertEqual((found.returncode, found.stdout), (1, ''))


if __name__ == '__main__':
    unittest.main()
