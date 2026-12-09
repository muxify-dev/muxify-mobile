"""Tests of e2e/failure_cause.py: python3 -I -m unittest discover -s e2e -p 'test_*.py'"""

import pathlib
import subprocess
import sys
import tempfile
import unittest

from failure_cause import environment_cause

HERE = pathlib.Path(__file__).resolve().parent


def log(*lines):
    return ''.join('[%3ds] %s\n' % (i, line) for i, line in enumerate(lines))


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
