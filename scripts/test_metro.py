"""Tests of e2e/lib/metro.sh with small servers in place of Metro: python3 -I -m unittest discover -s scripts -p
'test_*.py'"""

import pathlib
import socket
import subprocess
import sys
import tempfile
import time
import unittest

LIB = pathlib.Path(__file__).resolve().parents[1]/'e2e/lib/metro.sh'
SERVER = '''
import http.server, sys
class Status(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200); self.end_headers(); self.wfile.write(sys.argv[2].encode())
    def log_message(self, *a): pass
http.server.HTTPServer(("127.0.0.1", int(sys.argv[1])), Status).serve_forever()
'''


def free_range(size):
    """The first port of `size` ports in a row that nothing uses."""
    for first in range(18081, 19000, size):
        try:
            for port in range(first, first + size):
                with socket.socket() as s:
                    s.bind(('127.0.0.1', port))
            return first
        except OSError:
            continue
    raise RuntimeError('no free ports')


class Metro(unittest.TestCase):
    def setUp(self):
        self.first = free_range(3)
        self.ports = '%d-%d' % (self.first, self.first + 2)

    def checkout(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        return folder.name

    def serve(self, folder, port, status='packager-status:running'):
        server = subprocess.Popen([sys.executable, '-I', '-c', SERVER, str(port), status], cwd=folder)
        self.addCleanup(server.wait)
        self.addCleanup(server.kill)
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            with socket.socket() as s:
                if s.connect_ex(('127.0.0.1', port)) == 0:
                    return
            time.sleep(0.05)
        self.fail('the server did not start')

    def call(self, *command):
        return subprocess.run(['bash', '-c', '. "$0"; "$@"', str(LIB), *command], capture_output=True, text=True,
                              env={'PATH': '/usr/sbin:/usr/bin:/bin:/sbin', 'METRO_PORTS': self.ports})

    def test_each_checkout_finds_its_own_metro(self):
        one, two = self.checkout(), self.checkout()
        self.serve(one, self.first)
        self.serve(two, self.first + 1)
        self.assertEqual(self.call('metro_port', one).stdout, '%d\n' % self.first)
        self.assertEqual(self.call('metro_port', two).stdout, '%d\n' % (self.first + 1))
        self.assertEqual(self.call('metro_free_port').stdout, '%d\n' % (self.first + 2))

    def test_a_checkout_without_metro_finds_none(self):
        one, two = self.checkout(), self.checkout()
        self.serve(one, self.first)
        self.serve(two, self.first + 1, status='another program')
        done = self.call('metro_port', two)
        self.assertEqual((done.returncode, done.stdout), (1, ''))

    def test_no_free_port_fails(self):
        for port in range(self.first, self.first + 3):
            self.serve(self.checkout(), port)
        self.assertNotEqual(self.call('metro_free_port').returncode, 0)


if __name__ == '__main__':
    unittest.main()
