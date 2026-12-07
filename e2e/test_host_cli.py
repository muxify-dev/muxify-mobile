"""Tests of e2e/host_cli.py: python3 -I -m unittest discover -s e2e -p 'test_*.py'"""

import pathlib
import platform
import subprocess
import tempfile
import unittest

import host_cli


class HostCliTest(unittest.TestCase):
    def setUp(self):
        self.repo = pathlib.Path(tempfile.mkdtemp())/'muxify'
        self.repo.mkdir()
        self.git('init', '-q')
        self.old, self.pinned, self.new = (self.commit(name) for name in ('old', 'pinned', 'new'))
        self.folder = self.repo/'build/host-cli'
        self.folder.mkdir(parents=True)
        (self.folder/f'muxify-darwin-{platform.machine()}').write_text('a binary')

    def git(self, *args):
        return subprocess.run(['git', '-C', str(self.repo), '-c', 'user.name=t', '-c', 'user.email=t@t', *args],
                              check=True, capture_output=True, text=True).stdout.strip()

    def commit(self, name):
        self.git('commit', '-q', '--allow-empty', '-m', name)
        return self.git('rev-parse', 'HEAD')

    def build(self, commit, printed=None):
        line = f'muxify {commit[:8]} 1796000000'
        (self.folder/'version').write_text(line + '\n')
        return host_cli.problem(self.folder, self.pinned, lambda _: printed or line)

    def test_a_build_of_the_pinned_commit_or_a_newer_one_passes(self):
        self.assertIsNone(self.build(self.pinned))
        self.assertIsNone(self.build(self.new))

    def test_a_build_older_than_the_pinned_commit_fails_with_the_build_command(self):
        found = self.build(self.old)
        self.assertIn(f'older than the desktop commit {self.pinned[:8]}', found)
        self.assertIn('make host-cli', found)

    def test_a_binary_of_another_build_than_the_version_file_fails(self):
        self.assertIn('build it again', self.build(self.new, printed=f'muxify {self.old[:8]} 1795000000'))

    def test_linux_binaries_of_another_build_fail(self):
        (self.folder/'muxify-linux-aarch64').write_bytes(f'x{self.new[:8]} 1796000000'.encode() + b'\0y')
        self.assertIsNone(self.build(self.new))
        (self.folder/'muxify-linux-aarch64').write_bytes(f'x{self.old[:8]} 1795000000'.encode() + b'\0y')
        self.assertIn('muxify-linux-aarch64 is not a build of', self.build(self.new))

    def test_a_plain_swift_build_fails(self):
        (self.folder/'version').write_text('muxify dev 0\n')
        found = host_cli.problem(self.folder, self.pinned, lambda _: 'muxify dev 0')
        self.assertIn('not a make host-cli build', found)

    def test_a_repository_without_the_pinned_commit_fails(self):
        (self.folder/'version').write_text(f'muxify {self.new[:8]} 1796000000\n')
        found = host_cli.problem(self.folder, 'f' * 40, lambda _: f'muxify {self.new[:8]} 1796000000')
        self.assertIn('does not have the commit ffffffff', found)

    def test_no_binary_fails(self):
        (self.folder/f'muxify-darwin-{platform.machine()}').unlink()
        self.assertIn('no Host CLI at', self.build(self.new))


if __name__ == '__main__':
    unittest.main()
