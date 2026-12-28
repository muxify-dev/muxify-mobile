"""Tests of the daemon that the e2e harness gives its agent-device calls to, and of the sessions that it closes before a
suite, with a stub of agent-device:
python3 -I -m unittest discover -s e2e -p 'test_*.py'"""

import json
import os
import pathlib
import re
import shutil
import subprocess
import tempfile
import unittest

E2E = pathlib.Path(__file__).resolve().parent

AGENT_DEVICE = '''#!/bin/bash
case "$1 $2" in
  "session list") echo '{"data": {"sessions": [{"name": "mine"}]}}' ;;
  "device status") cat "$STUB_DIR/claims.json" ;;
  "close --session") shift; echo "$*" >>"$STUB_DIR/closed" ;;
esac
'''


class AgentDeviceDaemonTest(unittest.TestCase):
    def setUp(self):
        self.root = pathlib.Path(tempfile.mkdtemp()).resolve()
        self.addCleanup(shutil.rmtree, self.root, True)

    def state_dir(self, checkout, patch):
        for folder in ('e2e/lib', 'patches'):
            (self.root/checkout/folder).mkdir(parents=True, exist_ok=True)
        shutil.copy(E2E/'lib/agent-device-path.sh', self.root/checkout/'e2e/lib')
        (self.root/checkout/'patches/agent-device.patch').write_text(patch)
        script = '. "$1"; echo "$AGENT_DEVICE_STATE_DIR"'
        return subprocess.run(['bash', '-c', script, 'bash', str(self.root/checkout/'e2e/lib/agent-device-path.sh')],
                              capture_output=True, text=True, check=True).stdout.strip()

    def test_checkouts_share_a_daemon_only_with_the_same_patch(self):
        self.assertEqual(self.state_dir('a', 'one'), self.state_dir('b', 'one'))
        self.assertNotEqual(self.state_dir('a', 'one'), self.state_dir('b', 'two'))

    def test_a_session_of_another_daemon_is_closed_through_its_folder(self):
        (self.root/'agent-device').write_text(AGENT_DEVICE)
        (self.root/'agent-device').chmod(0o755)
        claim = {'owner': {'session': 'left', 'stateDir': '/other daemon'}}
        (self.root/'claims.json').write_text(json.dumps({'data': {'claims': [claim]}}))
        reset = re.search(r'^reset_simulator\(\) \{.*?^\}', (E2E/'run.sh').read_text(), re.M | re.S).group()
        script = 'stop_daemon_without_files() { :; }; timeout() { return 1; }; DEVICE=udid; APP=app\n' + reset + '\nreset_simulator || true'
        subprocess.run(['bash', '-c', script], check=True,
                       env={**os.environ, 'PATH': '%s:%s' % (self.root, os.environ['PATH']), 'STUB_DIR': str(self.root)})
        self.assertEqual((self.root/'closed').read_text().splitlines(),
                         ['--session left --state-dir /other daemon', '--session mine'])


if __name__ == '__main__':
    unittest.main()
