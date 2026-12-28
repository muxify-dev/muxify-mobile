"""Tests of the look that `e2e/run.sh` takes at the agent-device daemon before each suite, with a stub of agent-device and a
process that stands for the daemon:
python3 -I -m unittest discover -s e2e -p 'test_*.py'"""

import json
import os
import pathlib
import re
import shutil
import subprocess
import tempfile
import unittest

RUN_SH = pathlib.Path(__file__).resolve().parent/'run.sh'

AGENT_DEVICE = '''#!/bin/bash
case "$1 $2" in
  "daemon status") cat "$STUB_DIR/status.json" ;;
  "daemon stop") touch "$STUB_DIR/stopped" ;;
esac
'''


class StaleDaemonTest(unittest.TestCase):
    def setUp(self):
        self.root = pathlib.Path(tempfile.mkdtemp()).resolve()
        self.addCleanup(shutil.rmtree, self.root, True)
        (self.root/'agent-device').write_text(AGENT_DEVICE)
        (self.root/'agent-device').chmod(0o755)
        self.checkout = self.root/'checkout'
        self.program = self.checkout/'node_modules/agent-device/dist/src/internal/daemon.js'
        self.program.parent.mkdir(parents=True)
        self.program.write_text('echo up; read -r _\n')

    def start_daemon(self):
        daemon = subprocess.Popen(['/bin/bash', str(self.program)], cwd=self.checkout, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        self.addCleanup(daemon.wait)
        self.addCleanup(daemon.stdout.close)
        self.addCleanup(daemon.stdin.close)
        daemon.stdout.readline()
        (self.root/'status.json').write_text(json.dumps({'success': True, 'data': {'state': 'running', 'pid': daemon.pid}}))

    def stopped(self):
        look = re.search(r'^stop_daemon_without_files\(\) \{.*?^\}', RUN_SH.read_text(), re.M | re.S).group()
        env = {**os.environ, 'PATH': '%s:%s' % (self.root, os.environ['PATH']), 'STUB_DIR': str(self.root)}
        subprocess.run(['bash', '-c', look + '\nstop_daemon_without_files'], env=env, check=True)
        return (self.root/'stopped').exists()

    def test_a_daemon_with_its_files_stays(self):
        self.start_daemon()
        self.assertFalse(self.stopped())

    def test_a_daemon_whose_node_modules_are_gone_is_stopped(self):
        self.start_daemon()
        shutil.rmtree(self.checkout/'node_modules')
        self.assertTrue(self.stopped())

    def test_a_daemon_whose_start_folder_is_gone_is_stopped(self):
        self.start_daemon()
        shutil.rmtree(self.checkout)
        self.assertTrue(self.stopped())

    def test_no_daemon_is_no_failure(self):
        (self.root/'status.json').write_text(json.dumps({'success': True, 'data': {'state': 'stopped'}}))
        self.assertFalse(self.stopped())


if __name__ == '__main__':
    unittest.main()
